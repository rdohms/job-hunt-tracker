# Job Hunt Tracker

Zero-dependency Node app (`server.js`, `scraper.js`, `nblm.js`, static `public/`) plus an optional Python bridge (`bridge/`) for NotebookLM.

## Conventions

- Plain ESM, no build step, no runtime npm dependencies. Keep it that way.
- Persistence goes through `storage/` adapters (`json` default, `sqlite`, `d1`), picked by `STORAGE`. Adapter interface: `list`, `get` (null if missing), `put`, `putMany`, `remove`. `server.js` must not touch the data store directly.
- The `json` adapter keeps one JSON file per job in `DATA_DIR` (default `./data`, gitignored). Never write user data into the repo.
- `scripts/migrate.js <from> <to>` copies jobs between backends (upsert only). Always set `DATA_DIR`/`SQLITE_PATH` to throwaway paths when testing it.
- Treat any `DATA_DIR` as the user's live data: don't delete or bulk-rewrite it. Test against a throwaway `DATA_DIR` and a non-default `PORT`, and stop test servers by port (`lsof -nP -iTCP:<port> -sTCP:LISTEN -t`), not with a broad `pkill`.
- `sourced` and `trash` statuses are off-board (own pages, `OFF_BOARD` in `public/app.js`). `POST /api/jobs/source` is the AI intake endpoint (documented in the README); keep that doc in sync if its fields change. Manual URL adds go to `saved`.
- `core.js` is the runtime-neutral API shared by `server.js` (Node) and `worker.js` (Cloudflare Worker): no `node:*` imports there or in `scraper.js`/`access.js`/`storage/d1-binding.js`. `access.js` must keep failing closed. Instances (e.g. `../job-hunt-tracker-data-v2`) only hold Wrangler config.
- Company info (`company.js`) is optional and off unless `OPENWEBNINJA_API_KEY` is set. A failed lookup must never block saving a job.
- `public-posting.js` is the only unauthenticated surface (`GET /p/<id>`, Worker only, off unless `PUBLIC_POSTING_BASE` is set). It renders an explicit list of scraped fields; never add internal fields (notes, status, match, letter, company info) to it.
- NotebookLM features are optional and off unless `NOTEBOOK_ID` is set. `nblm.js` runs on Workers too: take config from the `env` argument, never `process.env`, and keep no shared module state. One-at-a-time handling lives in `bridge/app.py`, which refuses (429) instead of queueing.
- Config comes from env vars / `.env` (see `.env.example`).
