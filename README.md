# kelly-felder-bff

A backend-for-frontend (BFF) for the Kelly Felder storefronts. It sits between
the browser and the backend ([FLY](https://github.com/HNK-ENG/FLY)) and keeps
the login on the server. The backend's auth token is stored in Redis, and the
browser only gets an `HttpOnly` session cookie that scripts cannot read.

```
Browser ──/api/*──► frontend dev/preview proxy ──► BFF :4000 ──► FLY :8000
                                                     │
                                                   Redis (sessions)
```

## Running it

You need Docker with Docker Compose, and FLY's stack running first: the BFF
joins FLY's Docker network (`fly_default`) and calls its `backend` service.

```bash
cp .env.example .env      # set REDIS_PASSWORD to a long random string
docker compose up -d --build
curl http://localhost:4000/healthz      # {"status":"ok"}
```
