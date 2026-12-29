# QBR · Quarterly Boat Race

Ship Fast, Don't Sink — a real-time party game for an IT leadership retro.

Crews race cartoon boats to the 2027 finish line. Golive features to move, patch leaks before the hull floods, and spend AI Turbo when you want twice the speed and twice the risk.

## Play

1. Open the big screen at `/`. It creates a room and shows a QR code.
2. Players scan the QR code. That opens `/play?room=...` on their phones.
3. Each ship holds 4 crew. The next scan after a full ship launches the next boat, with a random English name.
4. On the host screen, press **Start**. The race lasts 90 seconds.
5. Phone controls:
   - **AI TURBO** on top: 2x speed and 2x leak risk, two charges per crew.
   - **Patching! / Bailing** on the bottom left: plug a leak and bail water.
   - **Golive! / Shipping** on the bottom right: move the boat forward, and maybe spring a leak.
6. After the round, the scorecard shows distance, golive features, patches, turbo uses, and a short retro takeaway.

The host screen also has Sound, Fullscreen (`F` / `Esc`), Play Again, Clear Room, New Room, and + Test Crew.

## Run locally

```bash
npm install
npm start
```

Then open [http://localhost:3000](http://localhost:3000).

Optional: `ROUND_SECONDS=20 npm start` shortens a round for a dry run.

## Tests

```bash
npm test
```

## Deploy

The app is a small Node/Express server with static files in `public/`.

- Locally, the TV and phones talk over WebSockets, with HTTP polling as a fallback.
- On Vercel, static files are served from the CDN (`/play` rewrites to `/play.html`) and API routes run through `api/index.js`. Clients switch to adaptive HTTP polling.
- For persistence across serverless instances, set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL` / `KV_REST_API_TOKEN`). You can also set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_DB_SECRET` if you already store rooms in Supabase. Without a shared store, rooms stay in memory on one process.

## Controls

- Host screen: Start, Play Again, Clear Room, New Room, + Test Crew, Sound, Fullscreen
- Phone: Golive / Shipping, Patching / Bailing, AI Turbo

## License

MIT. See [LICENSE](LICENSE).
