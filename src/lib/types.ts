// ---------- Users & RBAC ----------
export type UserRole = "employee" | "agent" | "admin";

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  passwordHash: string;
  department: string;
  createdAt: string;
  updatedAt: string;
  disabled?: boolean;
}
export type PublicUser = Omit<User, "passwordHash">;

/** Mock Active Directory entry (one per user email). */
export interface DirectoryAccount {
  email: string;
  locked: boolean;
  failedAttempts: number;
  passwordChangedAt: string;
  mustChangePassword: boolean;
  /** pending one-time password reset link (sha256 of the token) */
  resetTokenHash?: string;
  resetExpiresAt?: string;
}

// ---------- Chat ----------
export type MessageRole = "user" | "assistant" | "agent" | "system";

export interface Citation {
  n: number;
  chunkId: string;
  docId: string;
  title: string;
  section: string;
  file: string;
  snippet: string;
  score: number;
}

export interface Feedback {
  rating: "up" | "down";
  comment?: string;
  at: string;
}

export interface Message {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
  authorName?: string;
  citations?: Citation[];
  actionIds?: string[];
  meta?: TurnMeta;
  feedback?: Feedback;
}

export interface TurnMeta {
  outcome: TurnOutcome;
  confidence: number;
  mode: "llm" | "local";
  model?: string;
  latencyMs: number;
  intent: Classification;
  guardrails: { piiRedacted: string[]; injectionBlocked: boolean; outputFlags: string[] };
}

export type Intent =
  | "faq_question"
  | "password_reset"
  | "account_unlock"
  | "software_access"
  | "vpn_issue"
  | "hardware_issue"
  | "create_ticket"
  | "check_ticket_status"
  | "escalate_to_human"
  | "small_talk"
  | "out_of_scope";

export type Priority = "P1" | "P2" | "P3" | "P4";

export interface Classification {
  intent: Intent;
  priority: Priority;
  category: string;
  sentiment: "positive" | "neutral" | "negative";
  confidence: number;
}

export type ConversationStatus =
  | "ai" // the assistant is handling it
  | "waiting_agent" // escalated, in the agent queue
  | "agent" // a human agent has taken over; AI is paused
  | "resolved";

export interface Conversation {
  id: string;
  userId: string;
  title: string;
  status: ConversationStatus;
  assignedAgentId?: string;
  classification?: Classification;
  createdAt: string;
  updatedAt: string;
  escalatedAt?: string;
  escalationReason?: string;
  firstAgentResponseAt?: string;
  resolvedAt?: string;
  resolvedBy?: "ai" | "human";
  /** Removed from the requester's history (kept for IT: tickets, audit, analytics). */
  deletedByUserAt?: string;
  messages: Message[];
}

export type TurnOutcome = "answered" | "action_proposed" | "action_executed" | "clarify" | "handoff" | "blocked" | "human";

// ---------- Actions (function calling) ----------
export type ActionType =
  | "reset_password"
  | "unlock_account"
  | "request_software_access"
  | "create_ticket"
  | "get_ticket_status"
  | "escalate_to_human"
  | "run_vpn_diagnostics";

export type ActionStatus = "proposed" | "executing" | "cancelled" | "completed" | "failed" | "pending_approval" | "approved" | "rejected";

export interface ProposedAction {
  id: string;
  conversationId: string;
  userId: string;
  type: ActionType;
  args: Record<string, string>;
  summary: string;
  confirmPrompt: string;
  requiresApproval: boolean;
  status: ActionStatus;
  createdAt: string;
  updatedAt: string;
  result?: string;
  ticketId?: string;
}

export interface ActionLog {
  id: string;
  ts: string;
  actionId: string;
  tool: ActionType;
  userId: string;
  input: Record<string, string>;
  output: string;
  success: boolean;
  attempts: number;
  latencyMs: number;
}

// ---------- Tickets ----------
export type TicketStatus = "open" | "in_progress" | "pending_approval" | "resolved" | "closed" | "rejected";
export type TicketKind = "incident" | "access_request" | "password_reset" | "account_unlock" | "escalation";

export interface TicketEvent {
  id: string;
  ts: string;
  actor: string;
  type: "created" | "status" | "note" | "assigned" | "approval" | "sync";
  from?: string;
  to?: string;
  text?: string;
  internal?: boolean;
}

export interface Ticket {
  id: string;
  externalKey?: string; // Jira issue key
  conversationId?: string;
  userId: string;
  assigneeId?: string;
  kind: TicketKind;
  title: string;
  description: string;
  category: string;
  priority: Priority;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  events: TicketEvent[];
}

// ---------- Knowledge base ----------
export interface KbDocument {
  id: string;
  title: string;
  file: string;
  source: "seed" | "upload";
  category: string;
  version: number;
  status: "queued" | "processing" | "indexed" | "failed";
  error?: string;
  chunkCount: number;
  createdAt: string;
  updatedAt: string;
}

// ---------- Observability ----------
export interface LlmTrace {
  id: string;
  ts: string;
  conversationId: string;
  userId: string;
  query: string;
  intent: Intent;
  outcome: TurnOutcome;
  confidence: number;
  mode: "llm" | "local";
  model: string;
  latencyMs: number;
  retrievalMs: number;
  llmMs: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  retrieved: { chunkId: string; score: number }[];
  cited: string[];
}

export interface GuardrailEvent {
  id: string;
  ts: string;
  userId: string;
  type: "pii_redacted" | "injection_blocked" | "output_flag" | "rate_limited" | "doc_quarantined";
  detail: string;
}

export interface AuditEntry {
  id: string;
  ts: string;
  actorId: string;
  actorEmail: string;
  action: string;
  target?: string;
  detail?: string;
}

export interface MailMessage {
  id: string;
  ts: string;
  to: string;
  subject: string;
  body: string;
}

/** Pending email verification code for self-registration (one per email, code stored hashed). */
export interface EmailOtp {
  email: string;
  codeHash: string;
  sentAt: string;
  expiresAt: string;
  attempts: number;
}

export type WebhookEvent = "ticket.created" | "ticket.escalated" | "ticket.resolved" | "action.executed" | "feedback.negative";

export interface WebhookEndpoint {
  id: string;
  url: string;
  secret: string;
  events: WebhookEvent[];
  active: boolean;
  createdAt: string;
}

export interface WebhookDelivery {
  id: string;
  ts: string;
  endpointId: string;
  event: string;
  status: "delivered" | "failed";
  attempts: number;
  responseCode?: number;
  error?: string;
}

export interface Settings {
  confidenceThreshold: number;
  topK: number;
  llmRerank: boolean;
  llmInjectionCheck: boolean;
  simulateDirectoryOutage: boolean;
  rateLimitPerMinute: number;
}
