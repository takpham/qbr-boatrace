# QBR · Quarterly Boat Race

Ship Fast, Don't Sink — a real-time party game for an IT leadership offsite retro.

## Play

1. Open the big screen at `/`. It opens a room automatically.
2. Players scan the QR code, which opens `/play?room=...` for that room.
3. Each ship holds 4 crew. The next scan after a full ship pops up the next ship.
4. Start the 90-second race. Crews ship features, patch leaks, and spend AI Turbo.

## Run locally

```bash
npm install
npm start
```

Then open `http://localhost:3000`.

Optional: `ROUND_SECONDS=20 npm start` shortens a round for a dry run.

## Tests

```bash
npm test
```

## Vercel Deployment

- Static files in `public/` are served directly from Vercel's CDN (`/play` rewrites to `/play.html`).
- API routes (`/api/*`, `/health`) run via `api/index.js` pinned to `sin1` (Singapore).
- On Vercel, clients automatically use low-latency adaptive HTTP polling (`/api/config` returns `realtime: "poll"`) with lazy server-side race ticking on every request.
- For multi-instance persistence across cold starts, set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL` / `KV_REST_API_TOKEN`) in Vercel Environment Variables. Without them, rooms run in-memory on the single-region Fluid Compute instance.

## Controls

- Admin screen: Start Race, Play Again, Clear Room, Add Test Crew
- Phone: Ship Feature, Patch Leak, AI Turbo
