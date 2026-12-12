import type { IncomingMessage } from 'node:http'

export const SESSION_COOKIE = 'kf_session'

export const USER_ID_COOKIE = 'auth-user-id'

export function readCookie(
  request: IncomingMessage,
  name: string,
): string | undefined {
  for (const pair of (request.headers.cookie ?? '').split(';')) {
    const separator = pair.indexOf('=')
    if (separator === -1) continue
    if (pair.slice(0, separator).trim() === name) {
      return decodeURIComponent(pair.slice(separator + 1).trim())
    }
  }
  return undefined
}

export function hasSessionCookies(request: IncomingMessage): boolean {
  return (
    readCookie(request, SESSION_COOKIE) !== undefined ||
    readCookie(request, USER_ID_COOKIE) !== undefined
  )
}

function secure(request: IncomingMessage): boolean {
  return request.headers['x-forwarded-proto'] === 'https'
}

function cookie(
  request: IncomingMessage,
  name: string,
  value: string,
  maxAgeSeconds: number,
  httpOnly: boolean,
): string {
  return [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'SameSite=Lax',
    ...(httpOnly ? ['HttpOnly'] : []),
    ...(secure(request) ? ['Secure'] : []),
  ].join('; ')
}

export function sessionCookies(
  request: IncomingMessage,
  sessionId: string,
  userId: string,
  maxAgeSeconds: number,
): string[] {
  return [
    cookie(request, SESSION_COOKIE, sessionId, maxAgeSeconds, true),
    cookie(request, USER_ID_COOKIE, userId, maxAgeSeconds, false),
  ]
}

export function clearedSessionCookies(request: IncomingMessage): string[] {
  return [
    cookie(request, SESSION_COOKIE, '', 0, true),
    cookie(request, USER_ID_COOKIE, '', 0, false),
  ]
}
