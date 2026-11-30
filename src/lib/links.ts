/** Splits text into plain parts and http(s) links, so links can be rendered clickable. */
export type TextPart = { text: string; href?: string };

const URL_RE = /https?:\/\/[^\s<>"']+/g;

export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    // leave trailing sentence punctuation out of the link
    const url = m[0].replace(/[.,;:!?)\]]+$/, "");
    const start = m.index ?? 0;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ text: url, href: url });
    last = start + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Plain-text email body → simple HTML with clickable links that open in a new tab. */
export function textToHtml(text: string): string {
  const body = splitLinks(text)
    .map((p) => (p.href ? `<a href="${escapeHtml(p.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.text)}</a>` : escapeHtml(p.text)))
    .join("")
    .replace(/\n/g, "<br>");
  return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#1f1f1f">${body}</div>`;
}
