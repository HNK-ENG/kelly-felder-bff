// Settings come from the environment: docker-compose.yml and
// docker-compose.test.yml set them for the container.

function required(key: string): string {
  const value = process.env[key]?.trim()
  if (!value)
    throw new Error(
      `${key} is not set. Set it in the environment (see docker-compose.yml).`,
    )
  return value
}

const DAY_SECONDS = 24 * 60 * 60

export const config = {
  port: Number(required('BFF_PORT')),
  redisUrl: required('REDIS_URL'),
  redisPassword: required('REDIS_PASSWORD'),
  backendUrl: required('BACKEND_URL').replace(/\/+$/, ''),
  allowedOrigins: new Set(
    required('ALLOWED_ORIGINS')
      .split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  ),
  sessionMaxAgeSeconds:
    Number(process.env.SESSION_MAX_AGE_DAYS || 30) * DAY_SECONDS,
}
