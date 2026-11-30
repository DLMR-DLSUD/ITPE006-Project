# AI-HAS Architecture

AI-HAS is a single Next.js 16 application. Its route handlers form the REST API (`/api/v1`) and its React pages are the four UIs: chat portal, embeddable widget, agent desk and admin console. The business logic lives in plain TypeScript services under `src/lib/`. Routes stay thin: they parse input, call `requireRole(...)` and delegate to a service.

## 1. System overview

```mermaid
flowchart LR
  subgraph Clients
    E[Employee<br/>chat portal / widget]
    A[Agent<br/>agent desk]
    D[Admin<br/>console]
  end
  subgraph Next["Next.js app (Node)"]
    API["/api/v1 route handlers<br/>auth · RBAC · validation"]
    ORCH[Assistant orchestrator]
    GR[Guardrails<br/>PII · injection · output]
    RAG[RAG retriever<br/>BM25 + vectors + RRF]
    TOOLS[Tool layer<br/>confirm → execute]
    SVC[Services<br/>tickets · conversations · analytics · ingestion]
    STORE[(JSON store<br/>data/store.json)]
  end
  subgraph External
    OAI[OpenAI or Gemini<br/>chat · embeddings]
    DIR[Directory<br/>mock AD]
    JIRA[Jira Cloud<br/>or mock]
    MAIL[Mailbox<br/>mock SMTP]
    N8N[n8n / Slack / Discord]
  end
  E & A & D --> API
  API --> ORCH --> GR & RAG & TOOLS
  API --> SVC
  RAG --> OAI
  ORCH --> OAI
  TOOLS --> DIR & JIRA & MAIL
  SVC --> STORE
  TOOLS --> STORE
  SVC -- signed webhooks --> N8N
  JIRA -- status webhook --> API
```

| Layer | Implementation | Spec equivalent |
|---|---|---|
| LLM | `src/lib/llm.ts`, a fetch-based client for **OpenAI or Gemini** (`LLM_PROVIDER`): streaming chat with tool calls, JSON mode, embeddings | OpenAI API |
| Orchestration | `src/lib/assistant.ts` (hand-written pipeline) | LangChain |
| Vector + keyword search | `src/lib/kb.ts`: BM25 sparse + OpenAI dense vectors, Reciprocal Rank Fusion, optional LLM re-rank | Qdrant hybrid |
| Backend | Next.js route handlers (`src/app/api/v1`) | FastAPI |
| Persistence | `src/lib/store.ts`: JSON document store with an in-memory cache and write-behind | PostgreSQL |
| Frontend | Next.js App Router, React 19, Tailwind 4 | Next.js |
| Auth | HS256 JWT access + refresh cookies, scrypt hashing, `requireRole` | JWT + bcrypt |
| Automation | HMAC-signed webhooks + n8n workflow | n8n |

[ASSUMPTIONS.md](ASSUMPTIONS.md) explains each substitution.

## 2. RAG pipeline

```mermaid
flowchart TB
  subgraph Ingestion["Ingestion (background job)"]
    U[Upload PDF/DOCX/MD/TXT] --> P[Parse<br/>unpdf · mammoth]
    P --> C[Clean + normalise headings]
    C --> S{Injection scan}
    S -- instructions found --> Q[Quarantine<br/>status = failed]
    S -- clean --> K["Chunk by heading path<br/>~350 words, 40-word overlap"]
    K --> IDX[Register version<br/>rebuild index]
    IDX --> EMB[Embed chunks<br/>cached by content hash]
  end
  subgraph Query["Query time"]
    M[User message] --> R[PII redaction] --> I{Injection?}
    I -- yes --> BLK[Safe refusal + log]
    I -- no --> CL[Intent / priority / sentiment]
    CL --> BM[BM25 ranking]
    CL --> VEC[Cosine ranking]
    BM & VEC --> RRF[Reciprocal Rank Fusion<br/>+ optional LLM re-rank]
    RRF --> CONF{Confidence ≥ threshold?}
    CONF -- no --> NV["No verified information<br/>+ offer ticket"]
    CONF -- yes --> PR[Prompt = rules + sources + summary + last 12 turns]
    PR --> LLM[gpt-4o-mini, streamed, tools]
    LLM --> OUT[Output checks<br/>citations · secrets · scope]
    OUT --> ANS[Answer with citations + proposed actions]
  end
```

Key choices:
- **Chunking** keeps the heading path (`VPN Connection Troubleshooting SOP › VPN on macOS`) as metadata. The title and heading are also indexed with the body, so a short query like "VPN" still matches every VPN section.
- **Confidence** comes from cosine similarity when embeddings exist. Otherwise it combines query-term coverage with BM25 strength. Below the admin-set threshold (default 0.45), the assistant never answers from memory.
- **Citations**: the model must cite `[n]`. Markers pointing to sources that weren't supplied are removed. An answer with no valid citation is replaced with "I don't have verified information on that" and a ticket offer.

## 3. Function calling with confirmation

```mermaid
sequenceDiagram
  actor U as Employee
  participant UI as Chat UI
  participant API as /api/v1/chat
  participant LLM as gpt-4o-mini
  participant T as Tool layer
  participant AD as Directory (mock AD)
  participant M as Mailbox
  U->>UI: "I forgot my password"
  UI->>API: POST message (SSE)
  API->>LLM: rules + sources + history + tools
  LLM-->>API: tokens… + tool_call reset_password(user_email)
  API->>T: proposeActions() → normalise args (own email only)
  API-->>UI: done {message, actions:[proposed]}
  UI->>U: "Confirm password reset for employee@demo.com?"
  U->>UI: Confirm
  UI->>API: POST /api/v1/actions/:id {decision: confirm}
  API->>T: decideAction() → re-check ownership/role
  T->>AD: resetPassword() (retry ×3, exponential backoff)
  AD-->>T: reset link
  T->>M: email link
  T-->>API: completed + action_log + audit + webhook(action.executed)
  API-->>UI: "Done. Check Mailbox"
```

Read-only tools (`get_ticket_status`, `run_vpn_diagnostics`) run immediately. Every other tool waits for an explicit confirmation. Access requests wait again for an approver.

## 4. Escalation and human-in-the-loop

```mermaid
stateDiagram-v2
  [*] --> ai: first message
  ai --> waiting_agent: "Talk to a human" / escalate_to_human confirmed
  waiting_agent --> agent: agent takes over (AI paused)
  agent --> ai: hand back to AI
  waiting_agent --> ai: hand back
  ai --> resolved: 👍 / "Solved" / tool completed
  agent --> resolved: agent resolves
  resolved --> ai: user writes again
```

Escalating opens an `escalation` ticket and fires the `ticket.escalated` webhook (for the n8n → Discord/Slack alert). The conversation then appears in the agent queue, sorted by priority and age, with SLA timers (P1 15 min, P2 1 h, P3 4 h, P4 8 h). The chat and agent UIs poll every 2.5 s, so messages appear live.

## 5. Data model (ERD)

The store is a set of collections that mirror relational tables one to one. Swapping in PostgreSQL means re-implementing `tx()` and `read()` in `store.ts` only.

```mermaid
erDiagram
  USERS ||--o{ CONVERSATIONS : starts
  USERS ||--|| DIRECTORY_ACCOUNTS : "has (mock AD)"
  CONVERSATIONS ||--o{ MESSAGES : contains
  MESSAGES ||--o| FEEDBACK : "rated by"
  CONVERSATIONS ||--o{ ACTIONS : proposes
  ACTIONS ||--o{ ACTION_LOGS : "executed as"
  ACTIONS |o--o| TICKETS : creates
  CONVERSATIONS ||--o{ TICKETS : "escalates to"
  TICKETS ||--o{ TICKET_EVENTS : history
  USERS ||--o{ TICKETS : requests
  USERS |o--o{ TICKETS : "assigned to"
  KB_DOCUMENTS ||--o{ KB_CHUNKS : "split into"
  CONVERSATIONS ||--o{ LLM_TRACES : traced
  USERS ||--o{ GUARDRAIL_EVENTS : triggers
  USERS ||--o{ AUDIT_LOGS : performs
  WEBHOOK_ENDPOINTS ||--o{ WEBHOOK_DELIVERIES : receives
  USERS ||--o{ MAIL : receives

  USERS {
    uuid id PK
    string email UK
    string name
    enum role
    string passwordHash
    string department
    bool disabled
    ts createdAt
  }
  DIRECTORY_ACCOUNTS {
    string email PK
    bool locked
    int failedAttempts
    bool mustChangePassword
  }
  CONVERSATIONS {
    uuid id PK
    uuid userId FK
    enum status
    uuid assignedAgentId FK
    json classification
    ts escalatedAt
    ts resolvedAt
    enum resolvedBy
  }
  MESSAGES {
    uuid id PK
    enum role
    text content
    json citations
    json meta
    ts createdAt
  }
  FEEDBACK {
    enum rating
    text comment
    ts at
  }
  ACTIONS {
    uuid id PK
    uuid conversationId FK
    enum type
    json args
    enum status
    string ticketId FK
  }
  ACTION_LOGS {
    uuid id PK
    uuid actionId FK
    enum tool
    json input
    text output
    bool success
    int attempts
    int latencyMs
  }
  TICKETS {
    string id PK
    string externalKey
    enum kind
    enum status
    enum priority
    string category
    ts resolvedAt
  }
  TICKET_EVENTS {
    uuid id PK
    enum type
    string from
    string to
    text text
    bool internal
  }
  KB_DOCUMENTS {
    string id PK
    string title
    enum source
    int version
    enum status
    int chunkCount
  }
  KB_CHUNKS {
    string id PK
    string docId FK
    string section
    text text
    vector embedding
  }
  LLM_TRACES {
    uuid id PK
    int promptTokens
    int completionTokens
    float costUsd
    int retrievalMs
    int llmMs
    json retrieved
  }
  GUARDRAIL_EVENTS {
    uuid id PK
    enum type
    text detail
  }
  AUDIT_LOGS {
    uuid id PK
    string actorEmail
    string action
    string target
  }
  WEBHOOK_ENDPOINTS {
    uuid id PK
    string url
    string secret
    json events
    bool active
  }
  WEBHOOK_DELIVERIES {
    uuid id PK
    string event
    enum status
    int attempts
    int responseCode
  }
  MAIL {
    uuid id PK
    string to
    string subject
    text body
  }
```

## 6. Source map

| Path | Responsibility |
|---|---|
| `src/lib/assistant.ts` | Chat turn pipeline: guardrails → retrieval → routing → LLM/local → output checks → trace |
| `src/lib/kb.ts` | Chunking, BM25, embeddings cache, RRF, re-rank, confidence |
| `src/lib/ingest.ts` | Upload, parse, quarantine, versioning, re-index, delete |
| `src/lib/guardrails.ts` | PII redaction (Luhn-checked cards), injection heuristics + LLM check, output checks |
| `src/lib/classifier.ts` | Intent, P1–P4 priority, category, sentiment, confidence |
| `src/lib/actions.ts` | Tool schemas (strict JSON), propose/confirm/execute, approvals |
| `src/lib/integrations.ts` | Mock directory (with hashed one-time reset tokens), mailbox + real SMTP, Jira (real/mock), retry/backoff, signed webhooks |
| `src/lib/replies.ts` | The assistant's own replies, built from the person, the triage result and the proposed action |
| `src/lib/otp.ts` | Email verification codes for self-registration |
| `src/lib/links.ts` | Clickable links in Mailbox and HTML email |
| `src/lib/conversations.ts` | Escalation, takeover, reply, hand-back, resolve, SLA queue |
| `src/lib/metrics.ts` | Analytics: deflection, MTTR, latency percentiles, cost, gaps |
| `src/lib/auth.ts` | JWT, cookies, `requireRole`, error format, rate limiting |
| `src/lib/store.ts` | Persistence, cache, write-behind, audit/guardrail helpers |
| `src/app/api/v1/**` | REST endpoints (see [API.md](API.md)) |
| `src/components/**`, `src/app/**/page.tsx` | UIs |
