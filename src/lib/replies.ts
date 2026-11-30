import type { Classification, Priority, User } from "./types";
import { SLA_MINUTES } from "./sla";

/**
 * The assistant's own (non-LLM) replies, built from what we know in this turn: who is asking,
 * what they asked, the triage result and the details of any proposed action. Used when the
 * model returns a tool call with no text, in local mode, and for guardrail/scope answers.
 */

type Call = { name: string; args: Record<string, string> };
type Who = Pick<User, "name" | "email">;

export const firstName = (u: Pick<User, "name">) => u.name.trim().split(/\s+/)[0] || "there";

/** A short quote of what the person asked, for replies like: … on "printer won't print" */
export function topicOf(text: string, max = 60): string {
  const t = text.replace(/\s+/g, " ").trim().replace(/[?.!]+$/, "");
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

export function waitFor(p: Priority): string {
  const m = SLA_MINUTES[p];
  if (m < 60) return `${m} minutes`;
  const h = m / 60;
  return `${h} hour${h === 1 ? "" : "s"}`;
}

export function smallTalkReply(user: Who, text: string): string {
  return /thank/i.test(text)
    ? `You're welcome, ${firstName(user)}. Anything else IT can help with?`
    : `Hi ${firstName(user)}! I'm the IT helpdesk assistant. I can answer questions from the IT guides, reset your password, unlock your account, request software and open tickets. What do you need?`;
}

/** Ask for the details that matter for this kind of problem */
export function clarifyReply(user: Who, cls: Classification): string {
  const q: Partial<Record<Classification["intent"], string>> = {
    vpn_issue: "Are you on Windows or Mac, and what error code does the VPN app show?",
    hardware_issue: "Which device is it (laptop, printer name or meeting room), and what happens when you try to use it?",
    software_access: "Which app do you need, and what do you need it for?",
    password_reset: "Is it your company sign-in that fails, and do you see a message such as \"account locked\" or \"password expired\"?",
    account_unlock: "Is it your company sign-in that fails, and do you see a message such as \"account locked\" or \"password expired\"?",
  };
  return `Could you tell me a bit more, ${firstName(user)}? ${q[cls.intent] ?? "What are you trying to do, are you on Windows or Mac, and is there an error message?"}`;
}

export function outOfScopeReply(text: string): string {
  return `I don't have verified information on "${topicOf(text)}". I can only help with IT topics such as passwords, VPN, Wi-Fi, email, devices and software access. If this is an IT issue, tell me a bit more and I'll take a look.`;
}

/** No source covers the question: say so about THIS question and offer a ticket */
export function noInfoReply(text: string, cls: Classification): string {
  return `I don't have verified information on "${topicOf(text)}" in the IT guides, so I won't guess. I've drafted a ${cls.priority} ${cls.category} ticket so the service desk can help. Check it below and press Confirm.`;
}

export function escalationReply(user: Who, cls: Classification): string {
  return `Sure, ${firstName(user)}. I'll pass this chat to an IT agent with everything you've told me so far. For a ${cls.priority} issue, an agent usually replies within ${waitFor(cls.priority)}. Press Confirm below to join the queue.`;
}

/** Lead-in for an action card, naming exactly what will happen */
export function proposalReply(calls: Call[], user: Who, cls: Classification, hasSources: boolean): string {
  const call = calls.find((c) => !["get_ticket_status", "run_vpn_diagnostics"].includes(c.name));
  if (!call) return "";
  const a = call.args ?? {};
  const name = firstName(user);
  const email = a.user_email || user.email;
  switch (call.name) {
    case "reset_password":
      return `No problem, ${name}. I can email a one-time reset link to ${email}. It works once and expires in 15 minutes. Press Confirm below when you're ready.`;
    case "unlock_account":
      return `I can unlock ${email} for you, ${name}. Press Confirm below. If it locks again soon, update the password saved on your phone and other devices.`;
    case "request_software_access": {
      const sw = a.software_name || a.software || "this software";
      return `I'll request access to ${sw} for you. It needs approval, and you'll get an email with the decision. Check the details below, then press Confirm.`;
    }
    case "create_ticket": {
      const title = topicOf(a.title || a.description || "Support request");
      const p = a.priority || cls.priority;
      return hasSources
        ? `If the steps above don't fix it, I've drafted a ${p} ticket, "${title}", for the service desk. Check it below and press Confirm.`
        : `I don't have verified information on that in the IT guides, so I won't guess. I've drafted a ${p} ticket, "${title}", for the service desk. Check it below and press Confirm.`;
    }
    case "escalate_to_human":
      return escalationReply(user, cls);
    default:
      return "I've prepared this for you. Check the details below and press Confirm.";
  }
}
