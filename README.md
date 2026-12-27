# ClickBand

ClickBand is a collaborative, server-authoritative metronome platform that links a Telegram bot, an ASP.NET Core backend, a Vue 3 client and Redis-backed synchronization services. This repository implements the integration plan in `ClickBand_Integration_Plan.md`.

## Project layout

```
ClickBand.sln
├── src/ClickBand.Api        # ASP.NET Core API, SignalR hub, Telegram webhook
└── web                      # Vue 3 + Vite single-page client
```

## Backend

* **Tech stack**: .NET 9, ASP.NET Core, SignalR, StackExchange.Redis, Telegram.Bot.
* **Endpoints**:
  * `POST /api/rooms` – create a room with optional tempo/time signature.
  * `GET /api/rooms/{roomId}` / `DELETE /api/rooms/{roomId}` – retrieve or close a room.
  * `POST /api/telegram/webhook` – Telegram webhook guarded with `X-Telegram-Bot-Api-Secret-Token`.
  * `GET /health` – liveness and Redis health.
* **Real-time**: `/hubs/rooms` exposes hub methods for joining rooms, requesting metronome start/stop/tempo changes and clock pings. Server broadcasts snapshots, participant changes and sync payloads.
* **Redis schema**: room state (`room:{id}:state`), participants (`room:{id}:participants`), presets (`room:{id}:presets`, one hash field per slot), clock offsets (`room:{id}:client:{clientId}:offset`). All share the room TTL and are removed when the room is closed.

### Configuration

Defaults live in `appsettings.json`. Under Compose everything is set in one `.env` file, which `docker-compose.yml` maps to the containers.

| Environment variable | Description |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Telegram bot token used to send messages. |
| `TELEGRAM_WEBHOOK_SECRET` | Shared secret expected in the webhook header. |
| `APP_PUBLIC_ORIGIN` | Public URL used for invite links. |
| `NGROK_AUTHTOKEN`, `NGROK_PUBLIC_URL` | Tunnel credentials and static URL; the Telegram webhook is registered on that URL. |
| `ROOMS_*`, `SYNC_*` | Override defaults for tempo, TTL, sync lead time and drift thresholds. `SYNC_PING_SAMPLE_SIZE` and `Synchronization:ResyncIntervalMs` (appsettings) are pushed to clients and drive their clock-offset bursts and the refresh between runs (never while playing). `SYNC_ALIGN_AFTER_MS` (default 3000) is how long after the first beat the one-time alignment happens. |

## Frontend

* **Tech stack**: Vue 3 (SFC), Vite, TypeScript, @microsoft/signalr, date-fns.
* **Features**:
  * Create rooms from the web UI and surface shareable links.
  * Join an existing room, perform a multi-sample clock sync and display drift.
  * Control the metronome (start/stop/tempo) with optimistic UI locks.
  * Live participant list with relative timestamps.
  * Connection state badge (idle/connecting/connected/reconnecting/disconnected).
  * Local metronome engine aligns playback to server schedule within a few ms.
  * One alignment per run: 3 s after the first beat each client reports when it actually played it
    (`ReportFirstClick`), the server answers with how far to move, and the grid is then left alone
    until the metronome stops or a device's audio is enabled or interrupted mid-run.
  * Joining late, refreshing or reconnecting drops you straight into a metronome that is already
    playing, at the tempo it was started with.
  * Clocks are compared over a direct WebRTC data channel (`services/clockLink.ts`) with the
    longest-connected member when that is faster than the hub, i.e. on a shared router. Anyone
    without a direct path falls back to the hub measurement on their own.
  * Two site modes on one bench, chosen with the mode drum in the masthead. Both stay mounted, so
    switching to the tuner never leaves the room, drops the clock sync or stops the metronome.
  * Instrument tuner (`services/tuner.ts`): microphone pitch detection by the McLeod Pitch Method
    over a decimated signal, then a full-rate refinement pass on the winning lag — accurate to
    well under a cent from a 5-string bass low B up to a mandolin top E. Automatic string
    detection, a manual string lock, chromatic mode, a reference-tone pitch pipe and A4
    calibration from 415–466 Hz, across guitar (6/7/12-string), bass (4/5/6), ukulele, mandolin,
    banjo and the bowed strings, with the usual alternate tunings for each.
* **Environment variables** (optional, build time): `VITE_API_BASE_URL`, `VITE_SIGNALR_HUB_URL`.

To run locally:

```
cd web
npm install
npm run dev
```

## Docker & Compose

```
cp .env.sample .env                              # one-time: fill in the Telegram and ngrok values

docker compose --profile tunnel up --build -d    # web, API, Redis and the ngrok tunnel
docker compose up --build -d                     # the same without the tunnel
docker compose --profile tunnel down             # stop everything
```

Startup order is enforced by health checks: Redis → `clickband-api` → `clickband-web` → `ngrok`. The web
container proxies `/api/*` and `/hubs/*` to the API, so the site needs only one address:
`http://localhost:${WEB_PORT}` locally, or your ngrok URL. The API (`http://localhost:${API_PORT}/health`)
and Redis ports are bound to this machine only.

### Tunnel and Telegram

1. From the ngrok dashboard take your authtoken and static domain.
2. In `.env` set `NGROK_AUTHTOKEN`, and set both `NGROK_PUBLIC_URL` and `APP_PUBLIC_ORIGIN` to
   `https://your-name.ngrok-free.dev`.
3. Start with the `tunnel` profile. The API registers the Telegram webhook on that URL as it starts.

Logs: `docker compose logs ngrok`. Telegram renders inline buttons only for HTTPS URLs, so bot invites need
the public origin.

## Testing & validation

* `dotnet build ClickBand.sln` validates the backend, including SignalR hub compilation.
* Frontend type-checks via `npm run build`.
* End-to-end: create a room in the UI, note the invite link, open multiple browser tabs and confirm the metronome stays in sync (drift badge ≤ `SYNC_MAX_DRIFT_MS`).
