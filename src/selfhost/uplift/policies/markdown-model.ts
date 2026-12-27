/**
 * A small Markdown reader for policy text. It produces plain data that the
 * preview renders as React elements, so raw HTML in a policy is shown as text
 * and never interpreted. Links keep only web, mail and in-app addresses.
 */
export type Inline =
  | { type: "text"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; children: Inline[] };

export type Block =
  | { type: "heading"; level: 1 | 2 | 3 | 4; children: Inline[] }
  | { type: "paragraph"; children: Inline[] }
  | { type: "list"; ordered: boolean; items: Inline[][] }
  | { type: "quote"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "rule" };

/** Returns the address when it is safe to follow, otherwise null. */
export function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (/^(https?:\/\/|mailto:)/i.test(href)) return href;
  if (href.startsWith("/") && !href.startsWith("//") && !href.includes("\\")) return href;
  if (href.startsWith("#")) return href;
  return null;
}

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*|__[^_\n]+?__)|(\*[^*\n]+?\*|_[^_\n]+?_)|(\[[^\]\n]+\]\([^)\s]+\))/;

export function parseInline(text: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  while (rest) {
    const match = depth > 3 ? null : INLINE.exec(rest);
    if (!match) {
      out.push({ type: "text", text: rest });
      break;
    }
    if (match.index) out.push({ type: "text", text: rest.slice(0, match.index) });
    const [token, code, strong, em, link] = match;
    if (code) out.push({ type: "code", text: code.slice(1, -1) });
    else if (strong) out.push({ type: "strong", children: parseInline(strong.slice(2, -2), depth + 1) });
    else if (em) out.push({ type: "em", children: parseInline(em.slice(1, -1), depth + 1) });
    else if (link) {
      const split = link.indexOf("](");
      const label = parseInline(link.slice(1, split), depth + 1);
      const href = safeHref(link.slice(split + 2, -1));
      if (href) out.push({ type: "link", href, children: label });
      else out.push(...label);
    }
    rest = rest.slice(match.index + token.length);
  }
  return merge(out);
}

function merge(nodes: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (node.type === "text" && last?.type === "text") last.text += node.text;
    else if (node.type !== "text" || node.text) out.push(node);
  }
  return out;
}

export function parseMarkdown(source: string): Block[] {
  const lines = String(source || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", children: parseInline(paragraph.join(" ")) });
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flush();
      const body: string[] = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i]);
      blocks.push({ type: "code", text: body.join("\n") });
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: "heading", level: Math.min(4, heading[1].length) as 1 | 2 | 3 | 4, children: parseInline(heading[2]) });
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); blocks.push({ type: "rule" }); continue; }
    const bullet = /^\s*([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line);
    if (bullet) {
      flush();
      const ordered = /\d/.test(bullet[1]);
      const items: Inline[][] = [parseInline(bullet[2])];
      while (i + 1 < lines.length) {
        const next = /^\s*([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(lines[i + 1]);
        if (!next || /\d/.test(next[1]) !== ordered) break;
        items.push(parseInline(next[2]));
        i++;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const quote = [line.replace(/^\s*>\s?/, "")];
      while (i + 1 < lines.length && /^\s*>/.test(lines[i + 1])) quote.push(lines[++i].replace(/^\s*>\s?/, ""));
      blocks.push({ type: "quote", children: parseInline(quote.join(" ")) });
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}

/** Plain outline of the headings, for the editor's section list. */
export function outline(source: string): string[] {
  return parseMarkdown(source).filter((b): b is Extract<Block, { type: "heading" }> => b.type === "heading")
    .map(b => b.children.map(function text(node: Inline): string {
      return node.type === "text" || node.type === "code" ? node.text : node.children.map(text).join("");
    }).join(""));
}
