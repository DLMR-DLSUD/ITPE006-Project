import { describe, expect, it } from "vitest";
import { classify } from "@/lib/classifier";
import { clarifyReply, escalationReply, noInfoReply, outOfScopeReply, proposalReply, smallTalkReply, topicOf, waitFor } from "@/lib/replies";

const erin = { name: "Erin Employee", email: "employee@demo.com" };

describe("context-based replies", () => {
  it("names the person and the exact action", () => {
    const cls = classify("I forgot my password");
    expect(proposalReply([{ name: "reset_password", args: {} }], erin, cls, false)).toBe(
      "No problem, Erin. I can email a one-time reset link to employee@demo.com. It works once and expires in 15 minutes. Press Confirm below when you're ready.",
    );
    expect(proposalReply([{ name: "request_software_access", args: { software_name: "Tableau" } }], erin, cls, false)).toContain("access to Tableau");
    expect(proposalReply([{ name: "create_ticket", args: { title: "Bloomberg macros broken", priority: "P2" } }], erin, cls, false)).toContain(
      'a P2 ticket, "Bloomberg macros broken"',
    );
  });

  it("gives the expected wait when handing off to a person", () => {
    const cls = { ...classify("talk to a human"), priority: "P2" as const };
    expect(escalationReply(erin, cls)).toContain("For a P2 issue, an agent usually replies within 1 hour");
    expect(waitFor("P1")).toBe("15 minutes");
    expect(waitFor("P3")).toBe("4 hours");
  });

  it("quotes what was asked when it can't help, and keeps the phrase the evaluation checks", () => {
    const cls = classify("My Bloomberg terminal macros stopped working");
    expect(noInfoReply("My Bloomberg terminal macros stopped working?", cls)).toMatch(/don't have verified information on "My Bloomberg terminal macros stopped working"/);
    expect(outOfScopeReply("What's the best pizza in town?")).toContain('"What\'s the best pizza in town"');
    expect(topicOf("x".repeat(100)).length).toBe(60);
  });

  it("asks for the details that matter for the problem", () => {
    expect(clarifyReply(erin, { ...classify("vpn"), intent: "vpn_issue" })).toBe("Could you tell me a bit more, Erin? Are you on Windows or Mac, and what error code does the VPN app show?");
    expect(smallTalkReply(erin, "thanks!")).toBe("You're welcome, Erin. Anything else IT can help with?");
  });
});
