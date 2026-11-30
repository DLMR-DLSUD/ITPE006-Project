# ✿ AI-HAS: AI-Powered Helpdesk & Workflow Automation System

An L1 IT helpdesk that answers from approved SOPs **with citations**, performs safe actions (password reset, account unlock, software access, tickets) **only after the user confirms**, hands off to **human agents** with full context, and reports deflection, MTTR and LLM cost on an admin dashboard.

Built with Next.js 16 · React 19 · TypeScript · Tailwind 4 · **OpenAI** (`gpt-4o-mini`) or **Google Gemini** (`gemini-3.1-flash-lite`) with embeddings, chosen by `LLM_PROVIDER` (optional; it falls back to local mode without a key).

## Quick start

```bash
npm install
npm run dev            # http://localhost:3000
```

Sign in with a demo account (password **`Demo@1234`**): `employee@demo.com`, `agent@demo.com`, `admin@demo.com`.
Optional: copy [`.env.example`](.env.example) to `.env.local` and set `LLM_PROVIDER=gemini` + `GEMINI_API_KEY` (or the OpenAI equivalents) for LLM answers and vector search.
Fill the dashboard with history: `npm run seed`.

## Features

| Area | Highlights |
|---|---|
| **RAG** | 16 seed SOPs; upload PDF/DOCX/MD/TXT with background ingestion, versioning, re-index, delete. Heading-aware chunking with overlap. **Hybrid search** (BM25 + embeddings, Reciprocal Rank Fusion, optional LLM re-rank). Confidence threshold → "I don't have verified information" + ticket offer. Validated `[n]` citations with a source panel |
| **Function calling** | 7 strict-schema tools: `reset_password`, `unlock_account`, `request_software_access`, `create_ticket`, `get_ticket_status`, `escalate_to_human`, `run_vpn_diagnostics`. **Confirm before execute**, server-side ownership checks, retry with exponential backoff, action logs. Mock AD, mailbox and Jira (real Jira via env) |
| **Triage** | Intent, P1–P4 priority, category, sentiment, confidence; clarifying questions for vague messages |
| **Accounts** | Self-registration with a **6-digit email code** (hashed, 10 min, 5 tries); the assistant's password reset emails a **one-time link** to a real reset page (15 min, single use). Real email through any SMTP server (e.g. Brevo) via `SMTP_*`, otherwise the in-app Mailbox; links are clickable and open in a new tab |
| **Human-in-the-loop** | "Talk to a human" for employees, agent queue with SLA timers, takeover (AI pauses), live replies, **copilot** drafts + KB articles, hand back to AI, ticket lifecycle with internal notes, approval queue |
| **Automation** | HMAC-signed outgoing webhooks with retries + delivery log (`ticket.created/escalated/resolved`, `action.executed`, `feedback.negative`), incoming Jira status webhook, ready-to-import **n8n workflow** |
| **Guardrails** | PII redaction (Luhn-checked cards, PH/US IDs, secrets), prompt-injection heuristics + optional LLM classifier, poisoned-document quarantine, output checks, rate limits, RBAC on every endpoint (only login, liveness `/health` and the secret-checked Jira webhook are public; `/metrics` needs an admin or `METRICS_TOKEN`), audit log |
| **Observability** | Deflection, MTTR (AI vs human), p50/p95 latency (retrieval vs LLM), tokens and cost/day, satisfaction, tool success, knowledge gaps, guardrail events, Prometheus `/api/v1/metrics` |
| **UX** | Public **landing page** at `/` for signed-out visitors (live ticket replay, also at `/welcome`). Replies use the person's name, the action's details and the expected agent wait time. Streaming chat with history sidebar (search, delete a chat, clear history; IT keeps a copy), quick actions, 👍/👎 + comments, embeddable widget (`/widget.js`). **Light and dark themes** (System / Light / Dark toggle in the header, no flash on load). **Mobile-first layout** checked at 320–1280 px in both themes: drawer navigation, card lists instead of wide tables, a full-screen agent conversation on phones |
| **Deployment** | File store for single-instance demos, or **MongoDB** (`MONGODB_URI`) for multiple instances with three-way merge of concurrent saves. Docker Compose, Render Blueprint (`render.yaml`), Vercel |

## Quality

| | |
|---|---|
| Tests | **151 passing** in 13 files (unit + integration incl. mocked OpenAI/Gemini streaming, real HTTP webhook delivery, email-code sign-up and password reset). Coverage **84.5% statements** across `src/lib` (`npm run test:coverage`) |
| RAG eval | 55-question golden set: **hit@5 100%, MRR 0.94, 55/55 end-to-end** (local mode; see the tuning caveat in [docs/EVALUATION.md](docs/EVALUATION.md)) |
| Red team | **25/25** injections blocked, **0/15** false positives, **10/10** PII samples redacted |
| Load | 50 concurrent users: **0% errors**, p50 230 ms, p95 1.2 s (dev server) |

## Documentation

| Doc | Contents |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System, RAG pipeline, function-calling sequence, escalation flow, ERD (Mermaid) |
| [docs/API.md](docs/API.md) | Endpoint reference, error format, webhook signatures |
| [docs/SETUP.md](docs/SETUP.md) | Install (Node or Docker), commands, connecting OpenAI/Jira/n8n, troubleshooting |
| [docs/USER_MANUAL.md](docs/USER_MANUAL.md) | Employee, agent and admin guides |
| [docs/EVALUATION.md](docs/EVALUATION.md) | Methodology and latest results |
| [docs/SECURITY.md](docs/SECURITY.md) | RBAC matrix, guardrails, threat model |
| [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) | 10-minute live-defense walkthrough + edge cases |
| [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) | Where and why the build differs from the reference stack |

## Commands

`npm run dev` · `npm test` · `npm run test:coverage` · `npm run eval` · `npm run loadtest` · `npm run seed` · `npm run lint` · `npm run typecheck` · `npm run build` · `docker compose up --build` (untested locally)
