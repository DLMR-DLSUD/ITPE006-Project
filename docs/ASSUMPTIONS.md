# Assumptions and deviations from the spec

The team chose to **extend the existing Next.js app** rather than build the reference Python/Docker stack. The development PC has no Docker or Python, and the system needed to run and be testable with `npm run dev` alone. Every deviation keeps the same interface or behaviour, so it can be swapped later.

| Spec | Built | Why / how to upgrade |
|---|---|---|
| FastAPI + SQLAlchemy + Alembic | Next.js 16 route handlers (`/api/v1`) + TypeScript services | One language and one process; runs without Python. Services are framework-agnostic and could move behind Express/FastAPI |
| PostgreSQL 16 | JSON document store (`data/store.json`) with in-memory cache + write-behind | No database server needed for demos. Collections mirror tables 1:1 (ERD in ARCHITECTURE.md); replace `tx()`/`read()` in `store.ts` with Prisma/Drizzle + Postgres. For **several instances** (Render, Vercel), set `MONGODB_URI`: every request loads the latest snapshot from MongoDB and saves with a three-way merge, so concurrent writes from different instances are kept (`store.ts`, `merge.ts`, `mongo.ts`) |
| Qdrant hybrid (dense + sparse) | In-process BM25 + OpenAI embeddings (cached by content hash in `data/embeddings.json`), fused with RRF | The same algorithm (sparse + dense + RRF) without a vector DB server. ~100 chunks fit comfortably in memory. Swap `retrieve()` for Qdrant's hybrid query when the KB grows |
| Cross-encoder `bge-reranker-base` | Optional **LLM re-rank** (gpt-4o-mini), toggled in Settings | The spec allows an LLM re-rank fallback; no Python/ONNX runtime needed |
| OpenAI only | **OpenAI or Google Gemini**, switchable with `LLM_PROVIDER` (`src/lib/llm.ts`). Gemini goes through Google's OpenAI-compatible endpoint, so streaming, tool calling, JSON mode and embeddings share one code path; tool schemas are cleaned of fields Gemini rejects | Gemini path is covered by mocked tests only (no Gemini key on the dev PC). Its similarity calibration defaults are estimates |
| LangChain / LlamaIndex | Small hand-written pipeline (`assistant.ts`) + fetch-based OpenAI client | Fewer dependencies; every step is visible and testable. Prompt construction, tools and streaming follow OpenAI's documented formats |
| Redis (rate limiting, sessions, jobs) | In-memory fixed-window rate limiter; stateless JWT sessions; ingestion runs as an async background job in-process | Rate limits are per instance (data is shared through MongoDB, counters are not). Use Redis for exact limits across instances |
| WebSockets for live updates | Short polling (2.5 s chat/agent, 4 s queue) | Works on any host without a socket server. The UI shows the same "real-time" behaviour |
| shadcn/ui + Recharts | Tailwind components + lightweight SVG/CSS charts with hover tooltips | Fewer dependencies; custom pastel design system |
| bcrypt | scrypt (Node `crypto`) | Equivalent memory-hard KDF without a native module |
| MailHog | Built-in **Mailbox** page (mock SMTP inbox per user) | No extra container. Set `SMTP_HOST` (see SETUP) to also send real email via nodemailer |
| Mock AD/LDAP | `directory` in `integrations.ts` (lock state, reset links, simulated outage) | Same interface for a real LDAP/Graph API implementation |
| Jira real or mock | Both: `JIRA_MODE=real` uses Jira Cloud REST v3; mock by default | The real mode is implemented but untested here (no Jira credentials) |
| Microsoft Presidio | Custom regex recognisers + Luhn validation, tuned for PH and US identifiers | Presidio is Python-only |
| RAGAS | `evaluation/run-eval.ts` implements the same metric definitions (faithfulness and relevancy via an LLM judge, context precision/recall, hit-rate@k) | RAGAS is Python-only; metric definitions are in EVALUATION.md |
| Locust | `load_tests/loadtest.ts` (concurrent virtual users, p50/p95/p99, error rate, throughput) | No Python |
| Playwright E2E | API-level end-to-end flows in `tests/flows.test.ts` (employee reset, agent takeover, admin upload) | Browser automation not set up yet; candidate next step |
| mypy / ruff | `tsc --noEmit` (strict) / ESLint | TypeScript equivalents |
| Docker Compose with 8 services | `app` + `n8n` compose file | Fewer services because Postgres/Redis/Qdrant/MailHog/worker aren't needed. **Not run locally** (no Docker on the dev PC); CI builds the image |
| Langfuse (optional) | Built-in `llm_traces` (tokens, cost, retrieval/LLM latency, retrieved chunk scores) on the dashboard | Can be added later as an exporter |

## Other assumptions
- **Approvals**: agents act as the requester's manager delegate, because there is no org chart in the demo data.
- **Deflection** counts a conversation as AI-resolved when the user presses 👍 or "Solved", or when a self-service tool (reset/unlock) completes without a human being involved.
- **SLA targets** (first response): P1 15 min, P2 1 h, P3 4 h, P4 8 h.
- **Cost estimate** uses gpt-4o-mini list prices ($0.15 / $0.60 per 1M input/output tokens), configurable in `.env`.
- **Local mode** (no API key) is a deliberate fallback for offline demos: answers quote the best-matching SOP section verbatim.
- All directory, ticketing and email side effects are **simulated** unless real credentials are configured. No real passwords are changed.
