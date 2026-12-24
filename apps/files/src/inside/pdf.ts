// Names from what is inside (Labs): the title a PDF says it has, when that is written in the clear. Files is no PDF reader:
// where the title is packed away, or the file is locked, there is no title. Pure.

const latin = (bytes: Uint8Array) => { let out = ""; for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192)); return out; };
const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "", f: "" };

/** A string's bytes as words: UTF-16 or UTF-8 where it says so, else the plain Latin letters. */
function words(raw: string): string {
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(bytes);
  return new TextDecoder("windows-1252").decode(bytes);
}

/** The string that starts at `at`: "(Lease \(2026\))" or "<FEFF004C>". */
function stringAt(text: string, at: number): string | undefined {
  if (text[at] === "<") {
    const hex = /^<([0-9a-f\s]{0,4000})>/i.exec(text.slice(at, at + 4002))?.[1]?.replace(/\s/g, "");
    return hex ? words((hex.match(/../g) ?? []).map((pair) => String.fromCharCode(parseInt(pair, 16))).join("")) : undefined;
  }
  if (text[at] !== "(") return undefined;
  let out = "", depth = 1;
  for (let i = at + 1; i < Math.min(text.length, at + 2000); i++) {
    const c = text.charAt(i);
    if (c === "\\") {
      const octal = /^[0-7]{1,3}/.exec(text.slice(i + 1, i + 4))?.[0];
      if (octal) { out += String.fromCharCode(parseInt(octal, 8) & 255); i += octal.length; }
      else { const next = text[++i] ?? ""; out += ESCAPES[next] ?? (next === "\n" ? "" : next); }
    } else if (c === "(") { depth++; out += c; }
    else if (c === ")") { if (--depth === 0) return words(out); out += c; }
    else out += c;
  }
  return undefined;
}

const entities = (text: string) => text.replace(/&(amp|lt|gt|quot|apos|#\d{1,6}|#x[0-9a-f]{1,5});/gi, (all, name: string) => {
  const code = name[0] === "#" ? Number(/^#x/i.test(name) ? `0x${name.slice(2)}` : name.slice(1)) : 0;
  return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[name.toLowerCase()] ?? (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all);
});

/** `parts` are the start and the end of the file, which is where a PDF keeps this. */
export function pdfTitle(parts: readonly Uint8Array[]): string | undefined {
  const texts = parts.map(latin);
  if (!/^[\s\S]{0,1024}%PDF-/.test(texts[0]?.slice(0, 1040) ?? "")) return undefined;
  if (texts.some((text) => /\/Encrypt\s+\d+\s+\d+\s+R/.test(text))) return undefined;
  // Only the document's own record: the chapters of a PDF have a /Title each.
  const refs = texts.flatMap((text) => [...text.matchAll(/\/Info\s+(\d{1,9})\s+(\d{1,5})\s+R/g)]), last = refs.at(-1);
  if (last) {
    for (const text of [...texts].reverse()) {
      const head = [...text.matchAll(new RegExp(`(?<!\\d)${last[1]}\\s+${last[2]}\\s+obj\\s*<<`, "g"))].at(-1);
      if (!head) continue;
      const start = head.index + head[0].length, body = text.slice(start, start + 8000), key = /\/Title\s*(?=[(<])/.exec(body.split("endobj")[0] ?? "");
      const title = key && stringAt(body, key.index + key[0].length);
      if (title?.trim()) return title;
    }
  }
  for (const text of [...texts].reverse()) {
    const packet = /<dc:title>\s*<rdf:Alt>\s*<rdf:li[^>]{0,80}>([^<]{1,400})<\/rdf:li>/.exec(text)?.[1];
    if (packet) return entities(new TextDecoder().decode(Uint8Array.from(packet, (c) => c.charCodeAt(0))));
  }
  return undefined;
}
