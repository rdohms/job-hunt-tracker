# Job Hunt Tracker

A local-first job application tracker. Paste a job URL, get a scraped card on a drag-and-drop kanban board, and keep Markdown notes per job. Everything is stored as plain JSON files, one per job, so you can commit your search to git as often as you like.

- **No dependencies, no build step.** Just Node.
- **Your data stays yours.** The server binds to `127.0.0.1` and writes only to a folder you choose.
- **Optional AI extras.** Match scoring and cover letters via NotebookLM (unofficial, see below).

## Quick start

Requires Node 20.12 or newer.

```bash
git clone https://github.com/rdohms/job-hunt-tracker.git
cd job-hunt-tracker
cp -r data.example data     # optional: start with a few sample jobs
npm start                   # http://localhost:3000
```

## Using it

- **Add a job:** paste a URL into the top bar, or paste or drop a link anywhere on the board. The card lands in **Saved**.
- **Move it:** drag cards between Saved, Outreach (finding referrals and prepping), Applied, Screening, Interviewing, Offer and Rejected. Dropping into Rejected asks for a reason and notes (skippable).
  - **Saved:** found it and interested, no work done yet.
  - **Outreach:** before applying; finding an internal referral or contact and prepping (tailored resume, letter, research).
  - **Applied:** application or referral submitted, waiting to hear back.
  - **Screening:** early filters before the team: recruiter or HR call, questionnaires, assessments, take-homes.
  - **Interviewing:** live rounds with the team: hiring manager, technical, panel or onsite loop.
  - **Offer:** an offer is on the table; negotiating or deciding.
  - **Rejected:** closed without an offer (rejected, ghosted, withdrawn, position filled).

  Screening and Interviewing share one board slot, stacked. Hover a column title for its definition.
- **Sourced and Trash (off the board):** two more statuses have their own pages, linked in the header with counts. **Sourced** is an inbox for jobs an AI found for you (see [Sourcing API](#sourcing-api)); Save moves one to the board's Saved column, Trash discards it. **Trash** holds jobs you're not interested in; every card and job page has a 🗑 button. Trashed jobs are kept, so the same posting is never sourced twice, and can be restored or deleted for good. Pasting a URL always lands in **Saved**, and re-adding a sourced or trashed URL promotes it to Saved.
- **Open it:** click a card for the full page. Fields autosave. Notes are inline Markdown: click to edit, Esc or Cmd+Enter to render. `- [ ]` task checkboxes can be ticked directly.
- **Re-scrape:** the job page has a button to re-fetch scraped fields. Notes, status and referral are kept.
- **Paste the posting:** when scraping fails (login walls, blocked pages), open the **Scraped description** box at the bottom of the job page, paste the posting text and click **Extract from this text**. The text becomes the description, and pay, work type and location are filled in from it; the title and company are only set if they are empty or placeholders. The job page's other fields stay editable by hand. This does not look up the company, and NotebookLM still reads the job URL, not the pasted text.
- **Insider referral:** a 🤝 toggle on each card and job page.

### What gets scraped

Title, company, recruitment system (Greenhouse, Lever, Ashby, Workday, LinkedIn and about 20 more), pay, work type, location and the description. In order of preference:

1. Public ATS APIs (Greenhouse, Lever, Ashby), including career pages that embed them (`?ashby_jid=`, `?gh_jid=`)
2. A LinkedIn-specific parser for logged-out job pages
3. JSON-LD `JobPosting` data
4. OpenGraph tags and the page title
5. Text heuristics for pay and remote/hybrid/on-site

Scraping is best effort. Anything it misses is editable on the job page.

## Company info

With `OPENWEBNINJA_API_KEY` set (a subscription to OpenWeb Ninja's [Glassdoor Company Data API](https://www.openwebninja.com/api/company-database)), every new job, pasted or sourced, gets a short company summary. Lookups happen automatically only when a job is first added (not on re-scrape, edits or promotion), to protect the quota. The summary has a description, industry, HQ country, size and Glassdoor rating. It shows on the job page and on Sourced cards.

- Only an exact company name match is used (ignoring case, punctuation and suffixes such as Inc or GmbH). Otherwise nothing is shown; correct the name on the job page and look it up again.
- The result is stored on the job and reused for other jobs at the same company. The quota is billed per company record returned, up to 3 per lookup.
- A failed lookup never blocks adding a job. Fill gaps later with the button on the job page, or for all jobs with `node scripts/enrich.js` (`--dry-run` to count first).
- The company name is sent to OpenWeb Ninja. On Workers, set the key with `wrangler secret put OPENWEBNINJA_API_KEY`.

## Configuration

Settings come from environment variables, or from a `.env` file in the directory you launch from (see `.env.example`). Real environment variables win over the file.

| Variable | Default | Purpose |
|---|---|---|
| `STORAGE` | `json` | Storage backend: `json`, `sqlite` or `d1` (see [Storage backends](#storage-backends)) |
| `DATA_DIR` | `./data` | Folder holding the job JSON files (`json`), and the default home of `jobs.db` (`sqlite`). Relative paths resolve from where you launch. |
| `SQLITE_PATH` | `<DATA_DIR>/jobs.db` | SQLite database file |
| `CF_ACCOUNT_ID`, `D1_DATABASE_ID`, `CF_API_TOKEN` | empty | Cloudflare D1 credentials (token needs D1 Edit) |
| `OPENWEBNINJA_API_KEY` | empty | Enables [company info](#company-info) when set |
| `PORT` | `3000` | Web UI port |
| `NOTEBOOK_ID` | empty | Enables the NotebookLM features when set |
| `BRIDGE_PORT` | `8000` | NotebookLM bridge port |
| `BRIDGE_URL` | `http://127.0.0.1:8000` | Where the server finds the bridge |
| `BRIDGE_CLIENT_ID`, `BRIDGE_CLIENT_SECRET` | empty | Cloudflare Access service token, if the bridge is behind Access |

### Keeping your data in its own repo

The app and your data are meant to live apart. Keep a private repo with a `.env` and a `jobs/` folder, and launch the app from there:

```bash
cd my-job-data                       # contains .env with DATA_DIR=./jobs
node ../job-hunt-tracker/server.js   # or scripts/dev.js to include the bridge
```

Because `DATA_DIR` resolves from the launch directory, the app code and your job files never share a repository.

## Optional: NotebookLM match + cover letters

> **Unofficial.** This uses [`notebooklm-py`](https://github.com/teng-lin/notebooklm-py), which drives undocumented Google APIs with your signed-in session. It can break without notice and may violate Google's terms. Use a dedicated account if you can, and use it at your own risk.

You need [`uv`](https://docs.astral.sh/uv/) and a NotebookLM notebook set up as described below.

### Setting up your notebook

The notebook is the only thing the match and cover-letter features know about you, so build it deliberately. Create a notebook in NotebookLM and add sources such as:

- your resume (and older versions if they cover different work)
- recommendations, reviews and testimonials
- general information about you: achievements with numbers, projects, skills, career goals, what you want and don't want in a role, location and work-type preferences, salary expectations
- past cover letters, if you want the output to sound like you

NotebookLM suits this because it is a reference-based space: it answers from the sources you give it, with citations, instead of drawing on general knowledge. That keeps matches and letters tied to what you have actually provided, and the prompts also tell it never to invent experience. It reduces made-up details but does not make them impossible, so read every letter before sending it. The quality of the output follows the quality of the sources: vague sources give vague matches, and anything missing from the notebook will show up as a "gap".

Then copy the notebook's id from its URL (`notebook.google.com/notebook/<id>`) into `NOTEBOOK_ID`.

```bash
npm run bridge:login      # once: Google sign-in (downloads Chromium for Playwright)
# set NOTEBOOK_ID in .env (the id from the notebook URL)
npm run start:all         # tracker + bridge together
```

On a job page, **Analyze match** returns a score, verdict, strengths, gaps and red flags, stored in the job's JSON. **Generate cover letter** writes a short, objective letter into an editable Markdown box. Both send only the job URL to NotebookLM, so it must be able to read the posting. The bridge runs one request at a time: while it is working, another one fails with "NotebookLM is busy". A request is abandoned after about two minutes. Without `NOTEBOOK_ID`, these controls are hidden and `start:all` starts only the tracker.

## Sourcing API

Anything that can make an HTTP request (an AI agent, a script) can add jobs to the **Sourced** inbox. The server only listens on `127.0.0.1` and has no auth, so run the agent on the same machine.

```bash
curl -X POST http://localhost:3000/api/jobs/source -H 'content-type: application/json' -d '{
  "url": "https://boards.greenhouse.io/acme/jobs/123",
  "title": "Staff PHP Engineer",
  "company": "Acme",
  "location": "EU",
  "workType": "Remote",
  "pay": "€120k",
  "sourceNote": "PHP + AWS, remote EU, matches your profile"
}'
```

- Only `url` is required. If `title` or `company` is missing, the page is scraped to fill them in; fields you send win over scraped ones. Optional: `location`, `pay`, `workType` (`Remote`, `Hybrid`, `On-site`), `description`, `ats`, `sourceNote` (why it was picked; shown on the Sourced page).
- Send `{"jobs": [ {...}, {...} ]}` (max 50) to add several at once. The response is `{"results": [...]}` with one `created`, `duplicate` or `error` entry per job.
- A single job returns `201` with `{"result":"created","job":{...}}`, `409` with `"result":"duplicate"` if that URL is already tracked in **any** status (including Trash), or `400` for a bad URL.
- To see what already exists before searching: `GET /api/jobs?status=sourced,saved,trash` (comma-separated filter, all statuses if omitted).

## Storage backends

Pick one with `STORAGE`:

- `json` (default): one JSON file per job in `DATA_DIR`. Easy to diff and keep in git.
- `sqlite`: a single local file using Node's built-in `node:sqlite` (Node 22.5+, no npm packages).
- `d1`: Cloudflare D1 through its REST API, so the same data is reachable from anywhere. Create a database (`wrangler d1 create job-hunt`), then set `CF_ACCOUNT_ID`, `D1_DATABASE_ID` and an API token with D1 Edit permission. The `jobs` table is created automatically.

To move existing data between backends (upsert only, the source is left untouched):

```bash
node scripts/migrate.js json sqlite   # or: json d1, sqlite d1, ...
```

## Cloudflare (Workers + D1)

The same app runs as a Cloudflare Worker with a D1 database and Cloudflare Access in front. `core.js` is the runtime-neutral API (Web `Request` in, `Response` out) shared by `server.js` (Node) and `worker.js` (Workers). An instance is just a folder with a `wrangler.jsonc` that points at this repo; see `job-hunt-tracker-data-v2` for a working example and the deploy runbook. The Worker refuses all requests unless Cloudflare Access is configured (`access.js`). `ACCESS_AUD` may list several Access applications (comma-separated). A token with an `email` claim is a person; any other identity, such as an AI bot's Access service token, may only `POST /api/jobs/source` (`worker.js`). `scripts/export-sql.js` turns any backend into SQL you can load with `wrangler d1 execute`. NotebookLM features are off unless configured (see below).

### Public posting copy for NotebookLM

NotebookLM can't read some posting pages (JavaScript-rendered ones such as Ashby's), although the scraper gets the content through the ATS's public API. Set `PUBLIC_POSTING_BASE` (the Worker's https origin) and the Worker serves the scraped text of every job at `/p/<job id>`: a plain HTML page with the title, company, location, work type, pay, recruitment system, original URL and description, and nothing else (no notes, status, match, letter or company info). Match and cover-letter prompts then add "if you cannot read the posting at the URL above, use this copy" with that link, for jobs that have a description. A job without a description is not offered.

- Off unless the variable is set; then `/p/<id>` answers 404 for everything else.
- **Anyone with the link can read the posting**, so this also publishes text you pasted by hand from behind a login. The id is a random UUID, so links can't be guessed. Unset the variable to switch it off.
- The route must be reachable without Cloudflare Access: add an Access application for `<worker host>/p/*` with a **Bypass** policy for everyone (the Worker itself only serves `GET /p/<uuid>`).
- It only exists on the Worker. A local server can use it as well by setting `PUBLIC_POSTING_BASE` to the Worker's origin, so its prompts include the link.

### NotebookLM from the Worker

The bridge needs Python and your Google session, so it can't run on Workers. To use the features on a deployed instance, keep the bridge on your own machine and expose it through a Cloudflare Tunnel. Set `NOTEBOOK_ID` and `BRIDGE_URL` as Worker vars, and `BRIDGE_CLIENT_ID` and `BRIDGE_CLIENT_SECRET` with `wrangler secret put`. They only work while that machine and the bridge are up.

**The bridge has no authentication of its own** and can list and query every notebook in the account. Never expose it without protection: put an Access application with a service-token policy in front of the hostname, have `cloudflared` require and verify the Access token too, and route only `/notebooks/<NOTEBOOK_ID>/ask`.

## Data format

With `json` storage, one file per job in `DATA_DIR`, named `<id>.json`. The `sqlite` and `d1` backends store the same JSON per job in a `jobs(id, data)` table. See `data.example/` for samples. Files are pretty-printed with a trailing newline so diffs stay small.

## Development

```bash
npm run dev        # server with --watch
```

Test against a throwaway data folder so you never touch real data:

```bash
DATA_DIR=/tmp/jobs-test PORT=3999 node server.js
```

## License

[MIT](LICENSE)
