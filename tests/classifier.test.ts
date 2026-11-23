import { describe, expect, it } from "vitest";
import { classify, extractSoftware } from "@/lib/classifier";

describe("intent classifier", () => {
  it.each([
    ["I forgot my password", "password_reset"],
    ["my account is locked out", "account_unlock"],
    ["I forgot my password and I'm locked out", "password_reset"],
    ["I need access to Tableau", "software_access"],
    ["VPN keeps dropping", "vpn_issue"],
    ["laptop won't turn on", "hardware_issue"],
    ["please create a ticket for this", "create_ticket"],
    ["what's the status of TCK-1004?", "check_ticket_status"],
    ["can I talk to a human?", "escalate_to_human"],
    ["hello", "small_talk"],
    ["thanks!", "small_talk"],
    ["how do I set up outlook on my phone", "faq_question"],
    ["what's for lunch", "out_of_scope"],
  ])("%s → %s", (text, intent) => {
    expect(classify(text).intent).toBe(intent);
  });

  it("assigns priority P1 for security, P2 when blocked from working, P4 for requests", () => {
    expect(classify("I clicked a phishing link and entered my password").priority).toBe("P1");
    expect(classify("locked out and I have a client meeting").priority).toBe("P2");
    expect(classify("how do I request Visio").priority).toBe("P4");
  });

  it("detects negative sentiment", () => {
    expect(classify("VPN is STILL broken, this is ridiculous!!").sentiment).toBe("negative");
    expect(classify("thanks, that was helpful").sentiment).toBe("positive");
  });

  it("extracts software and justification", () => {
    expect(extractSoftware("I need access to Tableau for the quarterly sales dashboard")).toEqual({
      software: "Tableau",
      justification: "the quarterly sales dashboard",
    });
    expect(extractSoftware("can I get Visio").justification).toBe("");
  });
});
