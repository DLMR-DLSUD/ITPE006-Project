# API reference (`/api/v1`)

All endpoints use JSON, and authentication uses httpOnly cookies set by `/auth/login`. Errors always look like this:

```json
{ "error": { "code": "forbidden", "message": "This action requires role: admin.", "details": null } }
```

List endpoints accept `?page=&pageSize=` (max 100) and return `{ items, total, page, pageSize }`.

**Roles**: E = employee, A = agent, D = admin. Every endpoint enforces its role on the server with `requireRole(...)`.

## Auth
| Method | Path | Role | Body / notes |
|---|---|---|---|
| POST | `/auth/login` | public | `{email, password}` → sets `aihas_at` (15 min) + `aihas_rt` (7 d) cookies. Rate-limited 10/min per email |
| POST | `/auth/refresh` | refresh cookie | Rotates both tokens |
| POST | `/auth/logout` | any | Clears cookies |
| GET | `/auth/me` | E A D | Current user |
| POST | `/auth/register/otp` | public | `{email, password?}` → emails a 6-digit code (10 min, 5 tries, 30 s resend cooldown). Returns `{sentTo, expiresAt, resendAfterSeconds}`, plus `devCode` when no SMTP server is configured |
| POST | `/auth/register` | public | `{name, email, password, code, department?}` → verifies the emailed code, then creates an **employee** |
| GET | `/auth/reset-password?token=` | public | Checks a reset link before the form is shown → `{email, expiresAt}`. `400 invalid_token` (unknown or already used) or `400 token_expired` |
| POST | `/auth/reset-password` | public | `{token, password}` → sets a new sign-in password from the one-time link the `reset_password` tool emails (15 min, single use; a newer link cancels older ones). Also unlocks the directory account. Only a SHA-256 hash of the token is stored |

## Chat
| Method | Path | Role | Notes |
|---|---|---|---|
| POST | `/chat` | E A D | `{conversationId?, message}` → **SSE stream**: `conversation`, `user_message` (redacted), `token`*, `done {message, actions, status}` or `error` |
| GET | `/conversations` | E A D | Own conversations (`?scope=all` for staff) |
| GET | `/conversations/:id` | owner, A, D | Messages + referenced actions + linked tickets |
| POST | `/conversations/:id/escalate` | owner | "Talk to a human" |
| POST | `/conversations/:id/resolve` | owner | Marks solved (AI-resolved unless a human was involved) |
| POST | `/feedback` | owner | `{conversationId, messageId, rating: up|down, comment?}`; 👎 fires `feedback.negative` |

## Actions (function calling)
| Method | Path | Role | Notes |
|---|---|---|---|
| POST | `/actions/:id` | owner, A, D | `{decision: confirm|cancel, edits?}`. Arguments are re-validated and the user's ownership re-checked server-side |
| GET | `/actions/logs` | D | Tool call log (input, output, latency, attempts, success) |

Tools the model can call: `reset_password(user_email)`, `unlock_account(user_email)`, `request_software_access(software_name, justification)`, `create_ticket(title, description, category, priority)`, `get_ticket_status(ticket_id)`, `escalate_to_human(reason)`, `run_vpn_diagnostics(os, error_code)`.

## Tickets and approvals
| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/tickets` | E (own), A, D | `?status=&kind=&q=&scope=mine` |
| POST | `/tickets` | E A D | `{title, description, category, priority}` → synced to Jira (mock or real) |
| GET | `/tickets/:id` | owner, A, D | Ticket, timeline (internal notes hidden from employees), transcript, AI triage |
| PATCH | `/tickets/:id` | A D | `{status?, note?, internal?, assigneeId?}` with enforced transitions (409 if invalid) |
| GET | `/access-requests` | A D | Pending (`?status=all` for history) |
| POST | `/access-requests/:id` | A D | `{decision: approve|reject, note?}` |

## Agent desk
| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/agents/queue` | A D | Waiting + own active conversations, sorted by priority/age with SLA `dueAt` |
| POST | `/agents/:conversationId/takeover` | A D | Pauses the AI and posts "You are now chatting with …" |
| POST | `/agents/:conversationId/reply` | A D | `{content}` (assigned agent only) |
| POST | `/agents/:conversationId/handback` | A D | Returns the conversation to the AI |
| POST | `/agents/:conversationId/resolve` | A D | Resolves the conversation and linked tickets |
| GET | `/agents/:conversationId/copilot` | A D | `{draft, articles[]}` |

## Knowledge base (admin)
| Method | Path | Notes |
|---|---|---|
| GET | `/kb` | Documents with ingestion status |
| POST | `/kb` | multipart `file` (pdf/docx/md/txt ≤ 5 MB), `title?`, `category?` → `202` and a background job. JSON `{op:"restore_seeds"}` restores removed seed SOPs |
| GET | `/kb/:id` | Chunks |
| POST | `/kb/:id` | Re-index (new version) |
| DELETE | `/kb/:id` | Removes the document and its chunks/vectors from the index |
| GET | `/kb/search?q=` | Search test: ranked chunks with fused/BM25/cosine scores and the answer decision |

## Analytics and admin
| Method | Path | Notes |
|---|---|---|
| GET | `/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD` | KPIs, per-day series, breakdowns, knowledge gaps, tool stats |
| GET/POST | `/admin/users` | List / create users |
| PATCH | `/admin/users/:id` | `{role?, disabled?, unlock?}` (you can't demote or disable yourself) |
| GET | `/admin/audit?action=` | Audit log |
| GET/PATCH | `/admin/settings` | `confidenceThreshold, topK, llmRerank, llmInjectionCheck, simulateDirectoryOutage, rateLimitPerMinute` |
| POST | `/admin/demo` | `{op: "synthetic", count?}` or `{op: "reset"}` |

## Webhooks
| Method | Path | Role | Notes |
|---|---|---|---|
| GET/POST | `/webhooks` | D | Endpoints (secret shown once on create) + last 50 deliveries |
| PATCH/DELETE | `/webhooks/:id` | D | Edit / remove |
| POST | `/webhooks/:id` | D | Send a signed test event |
| POST | `/webhooks/jira?secret=` | Jira | Incoming status sync (`issue.key`, `issue.fields.status.name`) |

Outgoing events: `ticket.created`, `ticket.escalated`, `ticket.resolved`, `action.executed`, `feedback.negative`.

```http
POST <your endpoint>
X-AIHAS-Event: ticket.escalated
X-AIHAS-Signature: sha256=<hex HMAC of raw body with endpoint secret>

{"id":"…","event":"ticket.escalated","occurredAt":"…","data":{"ticketId":"TCK-1003","priority":"P2","category":"network","reason":"…","link":"http://localhost:3000/agent?c=…"}}
```

Verify the signature in n8n or Node:

```js
crypto.createHmac("sha256", secret).update(rawBody).digest("hex") === signature.slice(7)
```

## Ops
| Method | Path | Notes |
|---|---|---|
| GET | `/health` | Public liveness probe: `{status, checks: {store, users, kbChunks, llm, jira}}` |
| GET | `/metrics` | Admin session, or `Authorization: Bearer $METRICS_TOKEN` for scrapers. Prometheus text: conversations, AI-resolved, escalations, tokens, tool calls, guardrail events, latency quantiles |
