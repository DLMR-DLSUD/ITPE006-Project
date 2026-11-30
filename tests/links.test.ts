import { describe, expect, it } from "vitest";
import { splitLinks, textToHtml } from "@/lib/links";

describe("email links", () => {
  it("finds the reset link and leaves trailing punctuation out", () => {
    const parts = splitLinks("Reset here:\nhttps://app.example.com/reset-password?token=abc_123-x.\nThanks");
    expect(parts.filter((p) => p.href).map((p) => p.href)).toEqual(["https://app.example.com/reset-password?token=abc_123-x"]);
    expect(parts.map((p) => p.text).join("")).toBe("Reset here:\nhttps://app.example.com/reset-password?token=abc_123-x.\nThanks");
  });

  it("makes clickable HTML that opens a new tab and escapes the rest", () => {
    const html = textToHtml("<b>hi</b> see http://localhost:3000/reset-password?token=t1");
    expect(html).toContain('<a href="http://localhost:3000/reset-password?token=t1" target="_blank" rel="noopener noreferrer">');
    expect(html).toContain("&lt;b&gt;hi&lt;/b&gt;");
  });

  it("never links other schemes", () => {
    expect(splitLinks("javascript:alert(1)").some((p) => p.href)).toBe(false);
  });
});
