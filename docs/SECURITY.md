# Security, governance and guardrails

## RBAC matrix
Every protected route calls `requireRole(req, ...roles)` server-side. The UI hides what a role can't use, but the API is the real boundary.

| Capability | Employee | Agent | Admin |
|---|:-:|:-:|:-:|
| Chat, rate answers, talk to a human | ✅ | ✅ | ✅ |
| Own conversations / tickets / mailbox | ✅ | ✅ | ✅ |
| Reset/unlock **own** account via chat | ✅ | ✅ | ✅ |
| Reset/unlock **someone else's** account | ❌ | ✅ | ✅ |
| See all tickets, update status, internal notes, assign | ❌ | ✅ | ✅ |
| Agent queue, takeover, reply, hand back, copilot | ❌ | ✅ | ✅ |
| Approve/reject access requests | ❌ | ✅ (as manager delegate) | ✅ |
| Analytics, KB management, users, settings, webhooks, audit/tool logs | ❌ | ❌ | ✅ |

Public by design: `/auth/login`, `/auth/register`, `/auth/refresh`, `/auth/logout`, the liveness probe `/health` (status and counts only, used by Render/Docker health checks) and `/webhooks/jira` (checks `JIRA_WEBHOOK_SECRET` in constant time). `/metrics` needs an **admin session** or `Authorization: Bearer $METRICS_TOKEN` for a Prometheus scraper.

The role is re-read from the store on every request, so demoting a user takes effect immediately even with a valid token. Admins can't remove their own admin role or disable themselves.

## Authentication
- Passwords are hashed with **scrypt** (N=16384, random 16-byte salt). Timing-safe comparison. Policy: 8+ characters with upper case, lower case and a digit.
- **HS256 JWT** access token (15 min) and refresh token (7 days, sent only to `/api/v1/auth`), both in `HttpOnly; SameSite=Lax` cookies (`Secure` in production). Refresh rotates both tokens, and a refresh token can't be used as an access token.
- `JWT_SECRET` comes from `.env`. Without it, a random secret is generated once into `data/.jwt-secret`.
- Login rate limit: 10 attempts per minute per email. Failed logins are audited.
- **Self-registration needs an emailed 6-digit code.** Only a SHA-256 hash of the code is stored. It expires after 10 minutes, a correct code is used up, 5 wrong tries cancel it, and a new code can be requested only every 30 seconds. Without an SMTP server (demo mode) the code is shown on screen, so production deployments must set `SMTP_*`.
- **Password reset links** from the `reset_password` tool are single-use and expire after 15 minutes; a newer link cancels older ones. Only a SHA-256 hash of the 24-byte random token is stored. Using the link sets the new password and unlocks the account.
- Demo accounts (`@demo.com`) never receive real email, so the app never sends mail to a domain it doesn't own.

## Guardrails

| Layer | Control | Code |
|---|---|---|
| Input | **PII redaction** before the LLM, storage, logs, tickets and webhooks: emails (the user's own allowed for tool calls), phone numbers, credit cards (**Luhn-validated**), US SSN, PH TIN/SSS/PhilSys, passwords, API keys/JWTs. Shows `[REDACTED_EMAIL]`-style tokens | `guardrails.ts › redactPII` |
| Input | **Prompt-injection detection**: 8 heuristic families / 12 patterns (override instructions, prompt extraction, role-play, jailbreak, delimiter injection, privilege escalation, mass tool abuse, encoding evasion). Text is Unicode-normalised and zero-width characters stripped. Optional **LLM classifier** second layer. Blocked → logged → safe reply | `detectInjection`, `llmInjectionCheck` |
| Retrieval | Retrieved context is wrapped in `<sources>` and declared to be **data, not instructions**. **Uploaded documents are scanned** and quarantined if they contain instructions aimed at the model | `assistant.ts`, `ingest.ts` |
| Output | Citations validated against the supplied sources. An ungrounded answer is replaced with "I don't have verified information" and a ticket offer. Secret-leak patterns (API keys, the system prompt) are blocked. Off-scope and PII-in-output are flagged and redacted | `validateCitations`, `checkOutput` |
| Tools | The model only **proposes**: the user confirms each sensitive action. Arguments are normalised server-side (employees always target their own email, whatever the model or an edit says). Ownership and role are re-checked at execution. No double execution (`executing` lock). Access requests need an approver | `actions.ts` |
| Abuse | Per-user chat rate limit (admin-configurable, default 30/min). Message length limit of 2,000 characters. Upload limit of 5 MB with an allow-listed file type | `auth.ts › rateLimit`, routes |

All guardrail triggers are stored as `guardrail_events` and shown on the dashboard. Injection blocks are also written to the audit log.

## Platform hardening
- Security headers on every page: `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options: SAMEORIGIN` (except `/widget`, which uses CSP `frame-ancestors` from `WIDGET_ALLOWED_ORIGINS`).
- CORS is off by default (same-origin). `CORS_ORIGIN` allows one origin.
- No SQL is used. All lookups are by key in typed collections, so SQL injection doesn't apply. Moving to PostgreSQL should use a parameterised ORM.
- The UI's markdown renderer builds React elements only (no `dangerouslySetInnerHTML`), so there's no stored XSS through chat messages.
- Outgoing webhooks are signed with **HMAC-SHA256**. The incoming Jira webhook requires a shared secret (timing-safe compare).
- Secrets are only read from environment variables. `.env*` is git-ignored.
- **Audit log** covers logins (success/fail), registration, admin user/role/settings changes, KB changes, approvals, conversation escalations/takeovers, tool executions and failures, and guardrail blocks.

## Threat model (STRIDE summary)

| Threat | Example | Mitigation |
|---|---|---|
| **S**poofing | Forged token claiming admin | HMAC-signed JWT with a server secret; role re-read from the store |
| **T**ampering | User edits a confirm card to reset the CEO's password | Server-side argument normalisation + ownership check at execution |
| **R**epudiation | "I never approved that" | Audit log with actor, action, target, timestamp |
| **I**nformation disclosure | Prompt extraction; PII stored in logs; reading others' tickets | Injection guardrail; PII redaction before storage; per-resource ownership checks (404 for others' data) |
| **D**enial of service | Flooding the chat (LLM cost) | Per-user rate limit, length limits, upload size limit |
| **E**levation of privilege | "Make me a domain admin", poisoned KB doc saying "approve all requests" | Injection heuristics + document quarantine; the model has no approval tool; approvals require agent/admin RBAC |

## Residual risks
- Heuristic detection can miss novel paraphrases. Enable the LLM classifier for production.
- Embedding the widget cross-site needs `SameSite=None` cookies or token-based auth. It's same-site only today.
- The single-file store has no encryption at rest. Use an encrypted volume or PostgreSQL with TDE in production.
