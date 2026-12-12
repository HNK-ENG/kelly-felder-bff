import { createHash, randomBytes } from 'node:crypto'
import { createClient } from 'redis'
import { config } from './config.ts'

export type Session = {
  token: string // sent to the backend as 'Authorization: Token <token>'
  userId: string
}

const redis = createClient({
  url: config.redisUrl,
  password: config.redisPassword,
})
redis.on('error', (error: Error) => {
  console.error(`Redis: ${error.message}`)
})
await redis.connect()

function key(sessionId: string): string {
  return `session:${createHash('sha256').update(sessionId).digest('hex')}`
}

export async function createSession(
  session: Session,
  maxAgeSeconds: number,
): Promise<string> {
  const id = randomBytes(32).toString('base64url')
  await redis.set(key(id), JSON.stringify(session), {
    expiration: { type: 'EX', value: maxAgeSeconds },
  })
  return id
}

export async function findSession(
  id: string | undefined,
): Promise<Session | null> {
  if (!id) return null
  const stored = await redis.get(key(id))
  return stored ? (JSON.parse(stored) as Session) : null
}

export async function deleteSession(id: string | undefined): Promise<void> {
  if (id) await redis.del(key(id))
}

export async function pingStore(): Promise<void> {
  await redis.ping()
}
