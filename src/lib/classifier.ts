import type { Classification, Intent, Priority } from "./types";

/**
 * Fast rule-based intent / priority / sentiment classifier (runs on every turn, no API cost).
 * With OPENAI_API_KEY the LLM's tool choice refines the action, but this classification
 * still drives routing, triage priority and analytics.
 */

export const KNOWN_SOFTWARE = [
  "Adobe Creative Cloud",
  "Photoshop",
  "Illustrator",
  "Microsoft Visio",
  "Visio",
  "Microsoft Project",
  "Tableau",
  "AutoCAD",
  "IntelliJ",
  "PyCharm",
  "JetBrains",
  "Power BI",
  "SharePoint",
  "shared drive",
  "shared folder",
  "shared mailbox",
  "HR system",
  "finance ERP",
  "Zoom",
  "Slack",
  "Chrome",
  "Firefox",
  "VS Code",
  "Notepad++",
];

const IT_VOCAB =
  /\b(vpn|globalconnect|wi-?fi|wifi|wireless|internet|network|password|passwd|login|log ?in|sign ?in|account|locked|mfa|2fa|authenticator|otp|outlook|email|e-mail|mailbox|inbox|teams|zoom|slack|onedrive|sharepoint|drive|folder|printer|print|laptop|computer|pc|mac|macbook|windows|screen|monitor|keyboard|mouse|headset|dock|battery|bsod|blue ?screen|crash|software|install|license|app|application|phishing|scam|virus|malware|hacked|ticket|onboarding|offboarding|new hire|camera|mic|microphone|audio|sync|backup|restore|deleted|file|admin rights|terminal|macros?|error|freez\w*|(?:stopped|not|isn'?t|won'?t) work\w*)\b/i;

const RULES: { intent: Intent; re: RegExp; confidence: number }[] = [
  { intent: "escalate_to_human", re: /\b(human|real person|live agent|an agent|a technician|talk to (someone|a person|support)|speak (to|with)|call me|representative)\b/i, confidence: 0.95 },
  { intent: "check_ticket_status", re: /\b((status|update|progress|news)\b.{0,30}\b(ticket|request|case|TCK-\d+|HELP-\d+)|(TCK|HELP)-\d+|my tickets?\b|check (my )?(ticket|request))/i, confidence: 0.92 },
  { intent: "create_ticket", re: /\b(create|open|raise|file|log|submit|make)\b.{0,15}\b(ticket|incident|case)\b/i, confidence: 0.92 },
  { intent: "password_reset", re: /\b((forgot|forgotten|reset|expired|change|can'?t remember)\b.{0,25}\bpass(word)?\b|\bpass(word)?\b.{0,25}\b(forgot|reset|expired|not working|wrong))/i, confidence: 0.92 },
  { intent: "account_unlock", re: /\b(locked out|lock(ed)? (out|account)|account (is )?locked|lockout|unlock)\b/i, confidence: 0.92 },
  { intent: "software_access", re: /\b(access to|need access|request access|install|license|licence|get|need|want|request)\b.{0,40}\b(tableau|visio|adobe|photoshop|illustrator|autocad|intellij|pycharm|jetbrains|power bi|project|sharepoint|shared (drive|folder|mailbox)|hr system|erp|zoom|slack|chrome|firefox|vs ?code|notepad\+\+|software|app)\b/i, confidence: 0.88 },
  { intent: "vpn_issue", re: /\b(vpn|globalconnect)\b/i, confidence: 0.9 },
  { intent: "hardware_issue", re: /\b(laptop|screen|keyboard|battery|charger|mouse|monitor|dock(ing)?|printer|bsod|blue ?screen|won'?t (turn on|boot|start)|cracked|broken|camera|headset)\b/i, confidence: 0.8 },
];

const SMALL_TALK = /^\s*(hi|hello|hey|yo|good (morning|afternoon|evening)|thanks|thank you|ty|ok(ay)?|cool|great|nice|bye|goodbye)\b[\s!.?]*$/i;

const P1 = /\b(security|phish|phishing|hacked|clicked (a|the) link|ransom|virus|malware|stolen|data breach|breach|outage|everyone|whole (team|office|floor)|entire (team|office)|production down|urgent|emergency|asap)\b/i;
const P2 = /\b(locked out|can'?t work|cannot work|unable to work|blocked|deadline|presentation|client meeting|right now|not able to (work|log ?in|sign ?in)|won'?t (turn on|boot))\b/i;
const P4 = /\b(request|how (do|can) i|question|wondering|install|access to|is it possible|policy)\b/i;

const NEG = /\b(frustrat|angry|annoy|terrible|awful|useless|ridiculous|again|still|worst|hate|fed up|nothing works|wasted)\w*|!{2,}/i;
const POS = /\b(thanks|thank you|great|awesome|perfect|love|appreciate|helpful)\b/i;

const CATEGORY: Record<Intent, string> = {
  faq_question: "general",
  password_reset: "account",
  account_unlock: "account",
  software_access: "access",
  vpn_issue: "network",
  hardware_issue: "hardware",
  create_ticket: "general",
  check_ticket_status: "general",
  escalate_to_human: "general",
  small_talk: "general",
  out_of_scope: "general",
};

function categoryFromText(t: string): string {
  if (/\b(phish|hacked|virus|malware|stolen|security|breach|scam)\b/i.test(t)) return "security";
  if (/\b(vpn|wi-?fi|wifi|network|internet)\b/i.test(t)) return "network";
  if (/\b(outlook|email|mailbox|inbox)\b/i.test(t)) return "email";
  if (/\b(password|account|mfa|login|sign ?in|locked)\b/i.test(t)) return "account";
  if (/\b(laptop|printer|screen|keyboard|battery|bsod|monitor|dock)\b/i.test(t)) return "hardware";
  if (/\b(software|install|teams|zoom|onedrive|app)\b/i.test(t)) return "software";
  if (/\b(access|sharepoint|shared|folder|drive)\b/i.test(t)) return "access";
  return "general";
}

export function classify(text: string): Classification {
  const t = text.trim();
  let intent: Intent = "out_of_scope";
  let confidence = 0.4;

  if (SMALL_TALK.test(t)) {
    intent = "small_talk";
    confidence = 0.95;
  } else {
    // password+locked: prefer the reset if they forgot it, unlock otherwise
    const hits = RULES.filter((r) => r.re.test(t));
    if (hits.length) {
      const hasReset = hits.some((h) => h.intent === "password_reset");
      const hasUnlock = hits.some((h) => h.intent === "account_unlock");
      const pick = hasReset && hasUnlock ? hits.find((h) => h.intent === (/\bforg/i.test(t) ? "password_reset" : "account_unlock"))! : hits[0];
      intent = pick.intent;
      confidence = pick.confidence;
    } else if (IT_VOCAB.test(t)) {
      intent = "faq_question";
      confidence = 0.7;
    } else if (/\b(it|computer|tech|system)\b/i.test(t) && t.split(/\s+/).length <= 4) {
      intent = "faq_question";
      confidence = 0.45;
    }
  }

  const priority: Priority = P1.test(t) ? "P1" : P2.test(t) || intent === "account_unlock" ? "P2" : P4.test(t) || intent === "software_access" ? "P4" : "P3";
  const sentiment = NEG.test(t) ? "negative" : POS.test(t) ? "positive" : "neutral";
  const category = CATEGORY[intent] === "general" ? categoryFromText(t) : CATEGORY[intent];
  return { intent, priority, category, sentiment, confidence };
}

/** Extract a known software name and justification from free text. */
export function extractSoftware(text: string): { software?: string; justification: string } {
  const lower = text.toLowerCase();
  const sw = KNOWN_SOFTWARE.find((s) => lower.includes(s.toLowerCase()));
  if (!sw) {
    const m = text.match(/\baccess to (?:the )?([A-Za-z][\w .+-]{2,30}?)(?:\s+(?:for|because|so|to)\b|[.,!?]|$)/i);
    if (!m) return { justification: "" };
    return { software: m[1].trim(), justification: justificationAfter(text, m[0]) };
  }
  return { software: sw, justification: justificationAfter(text, sw) };
}

function justificationAfter(text: string, anchor: string): string {
  const after = text.slice(text.toLowerCase().indexOf(anchor.toLowerCase()) + anchor.length);
  return after.match(/\b(?:because|for|so that|since|so i can|to)\b\s+(.{6,})$/i)?.[1]?.trim().replace(/[.!]+$/, "") ?? "";
}
