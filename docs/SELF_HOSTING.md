# Self-Hosting Draftcube

Draftcube ships as a single non-root Node 22 container that serves the built web application, validated REST API, WebSocket live sync, and Streamable HTTP MCP endpoint on one port (`3000` by default).

## Quickstart with Docker Compose

1. Copy the example environment file and optionally set an authentication token:

```bash
cp .env.example .env
```

2. Build and start the container in detached mode:

```bash
docker compose up -d --build
```

3. Verify the service is healthy:

```bash
curl http://127.0.0.1:3000/healthz
curl http://127.0.0.1:3000/readyz
```

Open `http://127.0.0.1:3000` in your browser. Diagrams and custom icon assets are persisted in the `draftcube_data` named Docker volume mounted at `/data`.

For local development with a host-mounted `./data` folder, use `compose.dev.yml`:

```bash
docker compose -f compose.dev.yml up --build
```

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | TCP port the server listens on. |
| `HOST` | `0.0.0.0` | Network interface to bind. |
| `DATA_DIR` | `./data` (`/data` in Docker) | Directory where `diagrams/`, `icons/`, and optional `packs/` JSON files are stored. |
| `STATIC_DIR` | unset (`/app/public` in Docker) | Optional path to the built `packages/draftcube-app/build` SPA directory. |
| `AUTH_TOKEN` | unset | Optional Bearer token protecting `/api/*`, `/mcp`, and `/ws/diagrams/*`. |
| `CORS_ORIGINS` | unset | Comma-separated list of allowed CORS origins, or `*`. |
| `MAX_BODY_BYTES` | `5242880` | Maximum HTTP request payload size in bytes (5 MiB default). Requests exceeding this limit receive `413 Payload Too Large`. |
| `BASE_PATH` | unset | Optional URL prefix when serving behind a subpath (for example `/draftcube`). |
| `LOG_LEVEL` | `info` | Structured JSON log level: `debug`, `info`, `warn`, `error`, or `silent`. |

## Enabling Bearer Token Authentication

Set `AUTH_TOKEN` before exposing Draftcube on a shared network or the public internet:

```bash
openssl rand -hex 32
```

Add the generated value to `.env`:

```env
AUTH_TOKEN=your_generated_hex_token
```

When `AUTH_TOKEN` is set:

- REST requests to `/api/*` and MCP requests to `/mcp` must include `Authorization: Bearer <token>`.
- WebSocket upgrades to `/ws/diagrams/:id` must pass either `Authorization: Bearer <token>` or `?token=<token>`.
- Container probes `/healthz` and `/readyz` remain unauthenticated so orchestrators can monitor liveness and readiness.

## Reverse Proxies

Terminate TLS at a reverse proxy in front of Draftcube and forward WebSocket upgrades on `/ws/diagrams/*`.

### Caddy

```caddyfile
diagrams.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy forwards WebSocket `Upgrade` headers automatically.

### Traefik (Docker Labels)

Add labels to the `draftcube` service in `compose.yml`:

```yaml
labels:
  - "traefik.enable=true"
  - "traefik.http.routers.draftcube.rule=Host(`diagrams.example.com`)"
  - "traefik.http.routers.draftcube.entrypoints=websecure"
  - "traefik.http.routers.draftcube.tls.certresolver=letsencrypt"
  - "traefik.http.services.draftcube.loadbalancer.server.port=3000"
```

### Nginx

Ensure `proxy_http_version 1.1` and the `Upgrade` and `Connection` headers are configured so live WebSocket sync stays connected:

```nginx
server {
    listen 443 ssl http2;
    server_name diagrams.example.com;

    client_max_body_size 10m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

## Optional Icon Packs (`INSTALL_ICON_PACKS`)

By default, Draftcube ships with 18 built-in MIT isometric core icons and zero third-party icon bundles. You can install optional curated packs (`cloud-native-isometric`, `simple-icons-infra`, `open-tech-logos`) at runtime from **Icons & Assets → Packs**, via CLI, or baked into your Docker image at build time:

```bash
# Pre-install into a Docker image build
docker build --build-arg INSTALL_ICON_PACKS="cloud-native-isometric,simple-icons-infra" -t draftcube:local .

# Or install locally into DATA_DIR/packs/
DATA_DIR=./data npm run icons:install -- cloud-native-isometric simple-icons-infra open-tech-logos
```

Installed packs are stored atomically under `DATA_DIR/packs/<id>.json` with their upstream license metadata, creator attribution, and (for CC BY-ND 4.0 packs) unmodified SVGs plus upstream `README.md`.

## Backups

All persisted state lives inside `DATA_DIR` (`/data/diagrams/*.json`, `/data/icons/*.json`, and `/data/packs/*.json`). Every save uses an atomic temp-file write and rename, so files on disk are always valid JSON.

Back up the named Docker volume with a one-off archive command:

```bash
docker run --rm \
  -v draftcube_data:/data:ro \
  -v "$(pwd)":/backup \
  alpine tar czf "/backup/draftcube-backup-$(date +%Y%m%d).tar.gz" -C /data .
```

To restore from an archive:

```bash
docker compose down
docker run --rm \
  -v draftcube_data:/data \
  -v "$(pwd)":/backup \
  alpine sh -c "rm -rf /data/* && tar xzf /backup/draftcube-backup-YYYYMMDD.tar.gz -C /data"
docker compose up -d
```

## Health Probes

- `GET /healthz`: Returns HTTP `200` with `{ "status": "ok", "uptimeSeconds": <number>, "version": "<string>" }` while the process is alive.
- `GET /readyz`: Verifies that `DATA_DIR` (`diagrams/` and `icons/`) is readable and writable. Returns HTTP `200` with `{ "status": "ready" }` or HTTP `503` with `{ "status": "not_ready" }`.
