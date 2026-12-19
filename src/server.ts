import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import { config } from './config.ts'
import {
  SESSION_COOKIE,
  clearedSessionCookies,
  hasSessionCookies,
  readCookie,
  sessionCookies,
} from './cookies.ts'
import {
  createSession,
  deleteSession,
  findSession,
  pingStore,
} from './sessions.ts'

// Routes:
//   GET    /healthz            200 when Redis answers (Docker health check)
//   POST   /api/auth/session/  { token: <login link token> }  log in
//   DELETE /api/auth/session/                                 log out
//   GET    /api/auth/verify/   refused: it would hand the backend token to
//                              the browser; log in with the route above
//   *      /api/**             forwarded to the backend, with the session's
//                              token as 'Authorization: Token <token>'

// Browser apps on ALLOWED_ORIGINS may call this directly (CORS, with cookies).

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const MAX_BODY_BYTES = 1024 * 1024
const BACKEND_TIMEOUT_MS = 15_000

class HttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

createServer((request, response) => {
  allowOrigin(request, response)
  handle(request, response).catch((error: unknown) => {
    if (error instanceof HttpError) {
      sendJson(response, error.status, { message: error.message })
      return
    }
    console.error(error)
    if (response.headersSent) response.destroy()
    else sendJson(response, 502, { message: 'The service is unavailable.' })
  })
}).listen(config.port, () => {
  console.log(
    `BFF on http://localhost:${config.port}, backend ${config.backendUrl}`,
  )
})

async function handle(request: IncomingMessage, response: ServerResponse) {
  const method = request.method ?? 'GET'
  const url = new URL(request.url ?? '/', 'http://bff.invalid')

  if (url.pathname === '/healthz' && method === 'GET') {
    await pingStore()
    return sendJson(response, 200, { status: 'ok' })
  }

  if (!url.pathname.startsWith('/api/')) {
    throw new HttpError(404, 'Not found.')
  }

  // The browser's CORS preflight. Without the headers from allowOrigin (an
  // unknown origin), the browser blocks the real request.
  if (method === 'OPTIONS') {
    response.writeHead(204).end()
    return
  }

  if (UNSAFE_METHODS.has(method) && !isAllowedOrigin(request.headers.origin)) {
    throw new HttpError(403, 'This request is not allowed from this origin.')
  }

  if (url.pathname === '/api/auth/session/') {
    if (method === 'POST') return logIn(request, response)
    if (method === 'DELETE') return logOut(request, response)
    throw new HttpError(405, 'Method not allowed.')
  }

  if (url.pathname === '/api/auth/verify/') {
    throw new HttpError(404, 'Not found.')
  }

  return forward(request, response, method, url)
}

function isAllowedOrigin(origin: string | undefined): boolean {
  return origin !== undefined && config.allowedOrigins.has(origin)
}

function allowOrigin(request: IncomingMessage, response: ServerResponse) {
  response.setHeader('Vary', 'Origin')
  const { origin } = request.headers
  if (origin === undefined || !isAllowedOrigin(origin)) return

  response.setHeader('Access-Control-Allow-Origin', origin)
  response.setHeader('Access-Control-Allow-Credentials', 'true')
  if (request.method === 'OPTIONS') {
    response.setHeader(
      'Access-Control-Allow-Methods',
      'GET, POST, PUT, PATCH, DELETE',
    )
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    response.setHeader('Access-Control-Max-Age', '600')
  }
}

async function logIn(request: IncomingMessage, response: ServerResponse) {
  const body = parseJson((await readBody(request)).toString())
  const linkToken =
    typeof body === 'object' && body !== null && 'token' in body
      ? body.token
      : undefined
  if (typeof linkToken !== 'string' || !linkToken) {
    throw new HttpError(400, 'The login link is not valid.')
  }

  const verify = await fetch(
    `${config.backendUrl}/api/auth/verify/?token=${encodeURIComponent(linkToken)}`,
    {
      headers: backendHeaders(request, null),
      signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS),
    },
  )
  if (!verify.ok) return relay(response, verify)

  const { token, userId, email } = (await verify.json()) as {
    token: string
    userId: string
    email: string
  }

  await deleteSession(readCookie(request, SESSION_COOKIE))
  const sessionId = await createSession(
    { token, userId },
    config.sessionMaxAgeSeconds,
  )

  response.setHeader(
    'Set-Cookie',
    sessionCookies(request, sessionId, userId, config.sessionMaxAgeSeconds),
  )
  sendJson(response, 200, { userId, email })
}

async function logOut(request: IncomingMessage, response: ServerResponse) {
  await deleteSession(readCookie(request, SESSION_COOKIE))
  response.setHeader('Set-Cookie', clearedSessionCookies(request))
  response.writeHead(204).end()
}

async function forward(
  request: IncomingMessage,
  response: ServerResponse,
  method: string,
  url: URL,
) {
  const sessionId = readCookie(request, SESSION_COOKIE)
  const session = await findSession(sessionId)
  const hasBody = method !== 'GET' && method !== 'HEAD'

  const backendResponse = await fetch(
    `${config.backendUrl}${url.pathname}${url.search}`,
    {
      method,
      headers: backendHeaders(request, session?.token ?? null),
      body: hasBody ? new Uint8Array(await readBody(request)) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS),
    },
  )

  if (
    (backendResponse.status === 401 || (sessionId && !session)) &&
    hasSessionCookies(request)
  ) {
    await deleteSession(sessionId)
    response.setHeader('Set-Cookie', clearedSessionCookies(request))
  }

  return relay(response, backendResponse)
}

function backendHeaders(
  request: IncomingMessage,
  token: string | null,
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: request.headers.accept ?? 'application/json',
  }
  const contentType = request.headers['content-type']
  if (contentType) headers['Content-Type'] = contentType
  const language = request.headers['accept-language']
  if (language) headers['Accept-Language'] = language
  if (token) headers.Authorization = `Token ${token}`

  const forwardedFor = request.headers['x-forwarded-for']
  const peer = request.socket.remoteAddress
  const chain = [forwardedFor, peer].filter(Boolean).join(', ')
  if (chain) headers['X-Forwarded-For'] = chain

  return headers
}

async function relay(response: ServerResponse, backendResponse: Response) {
  const headers: Record<string, string> = {}
  for (const name of ['content-type', 'retry-after', 'location']) {
    const value = backendResponse.headers.get(name)
    if (value) headers[name] = value
  }
  const body = Buffer.from(await backendResponse.arrayBuffer())
  response.writeHead(backendResponse.status, headers).end(body)
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Request too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response
    .writeHead(status, { 'Content-Type': 'application/json' })
    .end(JSON.stringify(body))
}
