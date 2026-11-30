# Setup

## Option A: Node.js (tested on Windows 11, Node 24)

1. Install **Node.js 20 or newer** from https://nodejs.org (LTS).
2. Clone the repository and install the dependencies:
   ```bash
   git clone <repo-url> && cd ITPE006-Project
   npm install
   ```
3. Optional: enable the LLM by copying `.env.example` to `.env.local` and setting **one** of:
   - Gemini: `LLM_PROVIDER=gemini` and `GEMINI_API_KEY=...` (free key at https://aistudio.google.com/apikey)
   - OpenAI: `LLM_PROVIDER=openai` and `OPENAI_API_KEY=sk-...`

   Restart `npm run dev` after editing `.env.local`. **Admin → Settings** shows the active provider and model.
   Without a key the app runs in **local mode**: BM25 retrieval, answers quoted from the SOPs, and rule-based tool routing. Everything still works, so this is a good fallback for a live demo.
4. Start it:
   ```bash
   npm run dev          # http://localhost:3000
   ```
   On first start the store is created in `data/` with the demo users:

   | Email | Role | Password |
   |---|---|---|
   | employee@demo.com | Employee | Demo@1234 |
   | agent@demo.com | Agent | Demo@1234 |
   | admin@demo.com | Admin | Demo@1234 |
   | maria.santos@demo.com, jose.reyes@demo.com | Employee | Demo@1234 |

5. Optional: fill the dashboard with synthetic history:
   ```bash
   npm run seed          # or Admin → Settings → Generate synthetic conversations
   ```

Production build: `npm run build && npm start`.

## Option B: Docker

> The Docker files are included but haven't been run on the development machine yet (Docker wasn't installed there). The CI workflow builds the image on GitHub.

1. Install Docker Desktop (Windows/macOS) or Docker Engine + Compose (Linux).
2. `cp .env.example .env` and set `OPENAI_API_KEY` if you have one.
3. `docker compose up --build`
   - App: http://localhost:3000
   - n8n: http://localhost:5678. Import `automation/n8n/escalation_workflow.json`, activate it, then add `http://n8n:5678/webhook/aihas` under **Admin → Webhooks**.

Data persists in the `aihas-data` volume (`docker compose down -v` wipes it).

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm test` | Unit + integration tests (vitest) |
| `npm run test:coverage` | Tests + coverage report (`coverage/index.html`), fails below 70% |
| `npm run eval` | RAG + guardrail evaluation → `evaluation/reports/latest.md` |
| `npm run loadtest` | 50 users × 5 min against a running app (`VUS=`, `DURATION=` to change) |
| `npm run seed` | Synthetic conversations/tickets for the dashboard |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript |
| `make <target>` | Same targets for macOS/Linux/Git Bash |

## Connecting real systems

| System | How |
|---|---|
| OpenAI | `LLM_PROVIDER=openai` + `OPENAI_API_KEY`. Model and pricing can be overridden in `.env` |
| Google Gemini | `LLM_PROVIDER=gemini` + `GEMINI_API_KEY` (uses Google's OpenAI-compatible endpoint; default `gemini-3.1-flash-lite` + `gemini-embedding-001`). After switching, check **Admin → Knowledge base → Search test** cosine scores and tune `GEMINI_SIM_FLOOR`/`GEMINI_SIM_CEIL` so off-topic questions stay below the confidence threshold, then run `npm run eval` |
| Jira Cloud | `JIRA_MODE=real`, `JIRA_BASE_URL=https://<site>.atlassian.net`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEY`. For the status sync, add a Jira webhook to `POST {APP_URL}/api/v1/webhooks/jira?secret=<JIRA_WEBHOOK_SECRET>` |
| Email (SMTP) | `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_SECURE=true` for port 465, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`. Emails (e.g. sign-up verification codes) then go to real inboxes as well as the in-app Mailbox, and the sign-up page stops showing the code on screen |
| n8n / Make / Zapier | Admin → Webhooks (per-endpoint secrets), or `AUTOMATION_WEBHOOK_URL` + `WEBHOOK_SECRET` |
| Embedding the widget | Add `<script src="http://localhost:3000/widget.js" defer></script>` to any page on the same site. Set `WIDGET_ALLOWED_ORIGINS` to restrict framing |

## Troubleshooting

| Symptom | Fix |
|---|---|
| Thousands of "changes" in Git | `node_modules/` and `.next/` must be ignored in every folder (already in `.gitignore`). Delete the stray `ahas-temp/` folder |
| `Please sign in` loops in Docker over http | Keep `INSECURE_COOKIES=1` (set in compose) or serve over HTTPS |
| Answers say "local mode" | No `OPENAI_API_KEY` set, or the OpenAI call failed (see the server log). The app falls back automatically |
| Uploaded doc shows **failed: Quarantined** | The document contains text that looks like instructions to the AI (prompt injection). Remove it and re-upload |
| Reset the demo | Admin → Settings → Reset all demo data, or delete the `data/` folder while the server is stopped |
| Port 3000 busy | `npm run dev -- --port 3001` |
| PowerShell blocks `npm` scripts | Run from Git Bash, or `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
