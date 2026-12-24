// A small, safe Markdown reader. It produces a tree of text, never HTML: nothing the widget sends can inject markup.
// Supported: # headings, paragraphs, - / * / 1. lists, > quotes, ``` code, ---, **bold**, *italic*, `code`, [links](https://…).
export type Inline =
  | { t: "text"; v: string } | { t: "strong"; c: Inline[] } | { t: "em"; c: Inline[] } | { t: "code"; v: string } | { t: "br" } | { t: "link"; href: string; c: Inline[] };
export type Block =
  | { t: "h"; level: 1 | 2 | 3; c: Inline[] } | { t: "p"; c: Inline[] } | { t: "ul"; items: Inline[][] } | { t: "ol"; items: Inline[][] }
  | { t: "quote"; c: Inline[] } | { t: "code"; v: string } | { t: "hr" };

/** Only http, https and mailto links; everything else is shown as plain text. */
export function safeHref(href: string): string | null {
  const h = href.trim();
  return /^(https?:\/\/|mailto:)[^\s<>"']+$/i.test(h) ? h : null;
}

export function parseInline(src: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let buf = "";
  const flush = () => { if (buf) { out.push({ t: "text", v: buf }); buf = ""; } };
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\" && i + 1 < src.length && /[\\`*_\[\]()#>-]/.test(src[i + 1])) { buf += src[i + 1]; i += 2; continue; }
    if (ch === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i) { flush(); out.push({ t: "code", v: src.slice(i + 1, end) }); i = end + 1; continue; }
    }
    if (depth < 3 && (src.startsWith("**", i) || src.startsWith("__", i))) {
      const mark = src.slice(i, i + 2);
      const end = src.indexOf(mark, i + 2);
      if (end > i + 2) { flush(); out.push({ t: "strong", c: parseInline(src.slice(i + 2, end), depth + 1) }); i = end + 2; continue; }
    }
    if (depth < 3 && (ch === "*" || ch === "_") && src[i + 1] !== " " && (i === 0 || ch === "*" || /\W/.test(src[i - 1]))) {
      const end = src.indexOf(ch, i + 1);
      if (end > i + 1 && src[end - 1] !== " ") { flush(); out.push({ t: "em", c: parseInline(src.slice(i + 1, end), depth + 1) }); i = end + 1; continue; }
    }
    if (depth < 3 && ch === "[") {
      const close = src.indexOf("](", i);
      const end = close > 0 ? src.indexOf(")", close) : -1;
      if (close > 0 && end > close) {
        const label = src.slice(i + 1, close);
        const href = safeHref(src.slice(close + 2, end));
        flush();
        if (href) out.push({ t: "link", href, c: parseInline(label, depth + 1) });
        else out.push({ t: "text", v: label });
        i = end + 1; continue;
      }
    }
    buf += ch; i++;
  }
  flush();
  return out;
}

/** `breaks`: a line break in a paragraph stays one (a note typed line by line), instead of running on as Markdown would have it. */
export function parseMarkdown(src: string, breaks = false): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  const startsBlock = (l: string) => /^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s?|```|---+\s*$)/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (line.startsWith("```")) {
      const body: string[] = []; i++;
      while (i < lines.length && !lines[i].startsWith("```")) body.push(lines[i++]);
      i++;
      blocks.push({ t: "code", v: body.join("\n") });
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { blocks.push({ t: "h", level: Math.min(3, h[1].length) as 1 | 2 | 3, c: parseInline(h[2].trim()) }); i++; continue; }
    if (/^---+\s*$/.test(line)) { blocks.push({ t: "hr" }); i++; continue; }
    if (/^>\s?/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ""));
      blocks.push({ t: "quote", c: parseInline(q.join(" ")) });
      continue;
    }
    const ul = /^[-*+]\s+/.test(line), ol = /^\d+[.)]\s+/.test(line);
    if (ul || ol) {
      const re = ul ? /^[-*+]\s+/ : /^\d+[.)]\s+/;
      const items: Inline[][] = [];
      while (i < lines.length && re.test(lines[i])) items.push(parseInline(lines[i++].replace(re, "")));
      blocks.push({ t: ul ? "ul" : "ol", items });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !(para.length && startsBlock(lines[i]))) para.push(lines[i++].trim());
    blocks.push({ t: "p", c: breaks ? para.flatMap((l, n) => [...(n ? [{ t: "br" } as const] : []), ...parseInline(l)]) : parseInline(para.join(" ")) });
  }
  return blocks;
}
