# User manual

> 📸 Screenshot placeholders are marked **[SCREENSHOT: …]** for the team to capture.

## Signing in
Open http://localhost:3000. If you aren't signed in you'll see the landing page; click **Sign in** or **Try the live demo**. Use your account, or click one of the demo accounts (password `Demo@1234`). New employees can create their own account with **Create an employee account**: enter your name, email and password, then type the 6-digit code we email you (in demo mode, without an email server, the code is shown on screen and also lands in your **Mailbox**). Agent and admin roles are assigned by an admin.

[SCREENSHOT: login page with demo accounts]

### Light, dark and mobile
- The **theme button** (top right, also on the sign-in page) cycles **System → Light → Dark**. System follows your device setting and switches with it. Your choice is remembered on this browser.
- Everything works on a phone. Open the menu with **☰** (top left) for chats, tickets and the account menu. Lists such as tickets and users become cards on narrow screens.

---

## Employee

### Ask a question
1. Go to **Help chat** and type your issue, or tap a quick action (🔑 Reset my password, 🌐 VPN not connecting, 📦 Request software, 🎫 Check my ticket).
2. The answer streams in. Numbers like **[1]** are citations: click one, or a source chip under the answer, to see the exact guide section it came from.
3. Under each answer you'll see the detected topic, priority, confidence and response time.
4. **Did this help?** 👍 marks the issue as solved. 👎 lets you say what was missing.

[SCREENSHOT: answer with citations and source panel]

> Never type your password into the chat. If you type personal data such as a phone number, email or card number, it is redacted (🛡 PII redacted) before anything is stored or sent to the AI.

### Let the assistant do things for you
For password resets, account unlocks, software access and tickets, the assistant prepares a request card.
- Check and edit the details, then press **Confirm**. Nothing happens until you confirm, and **Cancel** discards it.
- **Password reset**: a one-time link is emailed to you (to your real inbox when the server sends email, and always to **Mailbox**). Click it to open the reset page in a new tab, then choose a new password and sign in with it. The link works once and expires after 15 minutes. Resetting also unlocks your account.
- **Software access**: add a business justification. The request waits for approval and the card updates by itself when it's decided.
- If a system is down, the card shows **Failed** with an explanation. Try again later or talk to a human.

[SCREENSHOT: confirm card for password reset] [SCREENSHOT: mailbox with reset email]

### Talk to a human
Press **🙋 Talk to a human** at any time (employees and admins; agents are the humans, so they don't see it). You join the agent queue, and when an agent joins, a banner says **"You are now chatting with Alex Agent."** The assistant stays quiet while the agent is helping you.

### Tickets and mailbox
- **Tickets** lists everything you've asked IT for, with live status. Click a ticket for its timeline, or create one manually with **＋ New ticket**.
- **Mailbox** is the demo inbox where emails from the helpdesk arrive (reset links, approval decisions).

### Chat history
The left sidebar lists your past conversations. Click one to reopen it, or **＋ New chat** to start fresh. Search by title, delete a single chat with its 🗑 button, or **Clear all**. Deleted chats disappear from your history but IT keeps a copy for your tickets. Chats that are currently with an agent can't be deleted until they're solved.

---

## Agent (L2 support)

### Escalation queue
**Agent desk → Escalation queue** lists waiting and active conversations, highest priority first. Each one shows:
- priority (P1–P4), category and sentiment (😟 frustrated)
- an **SLA timer** (P1 15 min, P2 1 h, P3 4 h, P4 8 h). It turns red when breached.

[SCREENSHOT: agent desk with queue, conversation and copilot]

### Handling a conversation
1. Select a conversation, read the transcript and the escalation reason. On a phone or tablet the conversation opens full screen; **←** goes back to the queue, and Copilot is below the conversation.
2. **Take over**: the AI pauses and the employee sees that you joined.
3. Reply in the box at the bottom. Messages reach the employee within a few seconds.
4. **✨ Copilot** on the right suggests a reply drafted from the knowledge base. Press **Use draft** to put it in the reply box and edit it before sending. Expand the KB articles to read the source.
5. Finish with **✓ Resolve**, or **Hand back to AI** if the assistant can continue.

### Approvals
**Agent desk → Approvals** lists software and resource access requests. Add an optional note, then **Approve** or **Reject**. The requester is emailed and their chat card updates.

### Tickets
**Tickets** shows all tickets. Open one to:
- move it through **Open → In progress → Resolved → Closed** (invalid jumps are blocked)
- assign it to an agent
- add notes. **Internal** notes are hidden from the requester.

---

## Admin

**Admin** opens the console. Admins can also use everything above.

| Tab | What you can do |
|---|---|
| 📊 Analytics | KPIs for any date range: ticket deflection, MTTR (AI vs human), latency p50/p95 (retrieval vs LLM), escalation rate, satisfaction, tool success, tokens and estimated cost, guardrail counts. Charts per day, tickets by category/priority, turn outcomes, most-cited SOPs, **knowledge gaps** (questions the KB couldn't answer) and recent guardrail events. Hover over bars for values |
| 📚 Knowledge base | Upload PDF/DOCX/MD/TXT (same title = new version). Watch the status (queued → processing → indexed / failed). View chunks, re-index, delete. **Search test** shows how a query is ranked and whether the bot would answer |
| 👥 Users | Change roles, disable/enable accounts, unlock locked accounts, add users |
| 🔗 Webhooks | Add endpoints (copy the signing secret shown once), choose events, send a test, pause, delete. See the delivery log |
| ⚙️ Settings | Confidence threshold, top-k, LLM re-ranking, LLM injection classifier, per-user rate limit, **simulate directory outage** (for demoing a failed tool call), generate synthetic data, reset demo data |
| 📜 Logs | Audit log (logins, admin actions, tool executions, guardrail triggers) and the tool-call log with inputs, outputs, attempts and latency |

[SCREENSHOT: analytics tab] [SCREENSHOT: knowledge base tab with search test]

---

## Embeddable widget
Add this to any intranet page on the same site:

```html
<script src="http://localhost:3000/widget.js" defer></script>
```

A floating ✿ button opens a compact chat (`/widget`) with the same features.
