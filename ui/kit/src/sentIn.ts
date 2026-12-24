// What another app sent here with "Send to…" (the standard intents `share.text` and `share.url`, CONTRACT § 3.8), read once for
// every app that turns words into things of its own: Canvas puts them on a board, Creative offers a session about them. The shell
// opens the view with `{ intent, data, from }`; `from` is the host's word for who sent it, everything in `data` is untrusted words
// from another app. So only the fields named here are read, each is cut to a length, nothing is ever markup, only http(s)
// addresses pass, and a way back is only ever opened in the app the host named (`back.app` does not exist on purpose).
//
// Pure, with no DOM: words in, an outline out.

export const SENT_LIMITS = { source: 200_000, title: 120, part: 4000, excerpt: 1200, url: 4096, parts: 2000 } as const;

/** View params that open the thing again in the app that sent it. */
export interface SentBack { view: string; params: Record<string, unknown> }

export interface SentIn {
  kind: "text" | "page";
  /** The app that sent it, as the host named it; absent when it named none. */
  from?: string;
  title: string;
  /** The words sent (`share.text`), or what the page says in short (`share.url`); "" for none. */
  text: string;
  /** A page's address and its site, for `share.url` and for words that are nothing but an address. */
  url?: string;
  site?: string;
  back?: SentBack;
}
/** null: these params carry nothing that was sent. `ok: false`: they do, and it cannot be used: "empty" words, or a "link" that is no web page. */
export type ReadSent = { ok: true; value: SentIn } | { ok: false; reason: "empty" | "link"; from?: string } | null;

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const APP_ID = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*){1,8}$/;
/** One line of words: control characters and runs of space become one space. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => {
  if (s.length <= max) return s;
  // Never half of an emoji.
  const end = /[\ud800-\udbff]/.test(s.charAt(max - 2)) ? max - 2 : max - 1;
  return `${s.slice(0, end).trimEnd()}…`;
};
const words = (v: unknown, max: number): string => (typeof v === "string" ? cut(line(v.slice(0, max * 8)), max) : "");

/** A web address: http or https, no name or password in it; null for anything else. */
export function webAddress(v: unknown): { url: string; site: string } | null {
  if (typeof v !== "string" || v.length > SENT_LIMITS.url || /\s/.test(v.trim())) return null;
  try {
    const u = new URL(v.trim());
    if ((u.protocol !== "https:" && u.protocol !== "http:") || !u.hostname) return null;
    u.username = ""; u.password = "";
    return u.href.length <= SENT_LIMITS.url ? { url: u.href, site: u.hostname.replace(/^www\./, "") } : null;
  } catch { return null; }
}

/** What was sent, read from view params. `readBack` is the SDK's `parseIntentBack`, which the kit does not depend on. */
export function readSent(params: unknown, readBack: (v: unknown) => SentBack | null): ReadSent {
  const p = rec(params);
  if (!p || (p.intent !== "share.text" && p.intent !== "share.url")) return null;
  const from = typeof p.from === "string" && p.from.length <= 128 && APP_ID.test(p.from) ? { from: p.from } : {};
  const d = rec(p.data);
  if (!d) return { ok: false, reason: "empty", ...from };
  const back = readBack(d.back);
  const title = words(d.title, SENT_LIMITS.title);
  const page = (at: { url: string; site: string }, text: string): ReadSent => ({
    ok: true, value: { kind: "page", ...from, title: title || at.site, text, url: at.url, site: at.site, ...(back ? { back } : {}) },
  });
  if (p.intent === "share.url") {
    const at = webAddress(d.url);
    return at ? page(at, words(d.excerpt, SENT_LIMITS.excerpt)) : { ok: false, reason: "link", ...from };
  }
  const text = typeof d.text === "string" ? tidy(d.text.trimStart().slice(0, SENT_LIMITS.source)) : "";
  if (!text) return { ok: false, reason: "empty", ...from };
  // Words that are nothing but an address are that page.
  const only = webAddress(text);
  if (only) return page(only, "");
  return { ok: true, value: { kind: "text", ...from, title, text, ...(back ? { back } : {}) } };
}

/** Line ends as \n and no other control characters but a tab, so a list keeps its shape. */
const tidy = (s: string): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  s.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").trim();

// ------------------------------------------------------------------ the outline of words

/** One thing the words say: an item of a list (`done` for a ticked one), or a paragraph. */
export interface SentPart { text: string; item?: true; done?: true }
export interface SentSection { title?: string; parts: SentPart[] }
export interface SentOutline { title: string; sections: SentSection[] }

const ITEM = /^(\s*)(?:[-*+•–]|\d{1,3}[.)])\s+(?:\[([ xX])\]\s+)?(\S.*)$/;
const HEADING = /^ {0,3}#{1,6}\s+(\S.*)$/;
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const FENCE = /^\s*(?:```|~~~)/;

/** Words without the marks Markdown puts in them: bold, code, strikes, and a link as its words and address. */
function plain(s: string): string {
  return s
    .replace(/!?\[([^[\]\n]{1,300})\]\((https?:\/\/[^\s()]{1,2000})\)/g, (_m, t: string, u: string) => (t === u ? u : `${t} (${u})`))
    .replace(/(\*\*|__|~~|`)(\S(?:[^\n]{0,498}?\S)?)\1/g, "$2");
}
const tidyPart = (s: string): string => cut(plain(s.slice(0, SENT_LIMITS.part * 2)).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).join("\n").trim(), SENT_LIMITS.part);

/**
 * The words as a title and sections: a heading starts a section, each list item and each paragraph is a part of it. Short lines
 * with no list marks and no blank line between them ("milk", "eggs", "bread") are a list a person typed, so each is a part.
 * The title is the one sent, else the first heading, else a short first line that stands over the rest, else `fallback`; words
 * that only repeat the title are left out.
 */
export function sentOutline(sent: Pick<SentIn, "title" | "text">, fallback: string): SentOutline {
  const rows = sent.text.split("\n");
  const typed = rows.length > 1 && rows.every((r) => r.trim() !== "" && r.length <= 100 && !ITEM.test(r) && !HEADING.test(r) && !FENCE.test(r) && !r.startsWith(">"))
    && sent.text.length / rows.length <= 60;
  const sections: SentSection[] = [{ parts: [] }];
  let open: { lines: string[]; item?: true; done?: true } | null = null, fence = false, count = 0;
  const close = () => {
    if (!open) return;
    const text = tidyPart(open.lines.join("\n"));
    if (text && count++ < SENT_LIMITS.parts) sections.at(-1)?.parts.push({ text, ...(open.item ? { item: true as const } : {}), ...(open.done ? { done: true as const } : {}) });
    open = null;
  };
  for (const raw of rows) {
    if (FENCE.test(raw)) { close(); fence = !fence; continue; }
    if (fence) { open ??= { lines: [] }; open.lines.push(raw); continue; }
    const row = raw.replace(/^(?:\s{0,3}>\s?)+/, "");
    if (!row.trim() || RULE.test(row)) { close(); continue; }
    const heading = HEADING.exec(row);
    if (heading?.[1]) { close(); sections.push({ title: cut(line(plain(heading[1].slice(0, 1000)).replace(/\s#+\s*$/, "")), 80), parts: [] }); continue; }
    const item = ITEM.exec(row);
    if (item?.[3]) { close(); open = { lines: [item[3]], item: true, ...(item[2] && item[2] !== " " ? { done: true as const } : {}) }; continue; }
    if (typed) { close(); open = { lines: [row], item: true }; continue; }
    // Under an item, an indented line goes on with it; one at the margin is a paragraph of its own.
    if (open?.item && !/^\s/.test(row)) close();
    open ??= { lines: [] };
    open.lines.push(row);
  }
  close();
  const [lead, first] = sections;
  let title = sent.title;
  if (!title && lead && !lead.parts.length && first?.title && (first.parts.length || sections.length > 2)) title = first.title;
  if (!title && lead && !typed) {
    const [top, next] = lead.parts;
    if (top && !top.item && (next || sections.length > 1) && top.text.length <= 80 && !top.text.includes("\n")) title = top.text.replace(/:$/, "");
  }
  title ||= fallback;
  const same = (s: string | undefined) => s !== undefined && s.replace(/:$/, "").toLowerCase() === title.toLowerCase();
  const start = lead?.parts[0];
  if (lead && start && (typed || !start.item)) {
    const [head, ...rest] = start.text.split("\n");
    if (same(start.text)) lead.parts.shift();
    else if (rest.length && same(head)) start.text = rest.join("\n");
  }
  if (lead && !lead.parts.length && first && same(first.title)) delete first.title;
  return { title: cut(title, SENT_LIMITS.title), sections: sections.filter((s) => s.parts.length > 0) };
}

// ------------------------------------------------------------------ who sent it

/** Mini's own apps by name and icon, for a receiver that may not list the installed ones. */
const OWN: Readonly<Record<string, readonly [name: string, icon: string]>> = {
  agent: ["Agent", "agent"], browser: ["Browser", "globe"], builder: ["Builder", "puzzle"], canvas: ["Canvas", "lay1"], checkin: ["Check-ins", "users"], creative: ["Creative", "users"],
  dashboard: ["Dashboard", "grid"], editor: ["Editor", "file"], files: ["Files", "folder"], focus: ["Focus", "clock"], notes: ["Notes", "note"], reader: ["Reader", "book"],
  recipes: ["Recipes", "list"], remote: ["Remote", "phone"], schedule: ["Schedule", "cal"], teamboard: ["Board", "kanban"], terminal: ["Terminal", "term"], voice: ["Voice", "mic"],
};
const ownApp = (from: string | undefined) => {
  const own = from?.startsWith("dev.mini.") ? from.slice(9) : "";
  return Object.hasOwn(OWN, own) ? OWN[own] : undefined;
};
/** The sending app's name as Mini shows it: from the installed apps when they can be read, else one of Mini's own; null when neither knows it. */
export function sentAppName(from: string | undefined, apps?: unknown): string | null {
  if (!from) return null;
  const app = Array.isArray(apps) ? apps.map(rec).find((a) => a?.id === from) : null;
  const name = app ? words(app.name, 40) : "";
  if (name) return name;
  return ownApp(from)?.[0] ?? null;
}
/** The icon to show beside "From …": the sending app's when it is one of Mini's own, else what was sent, a page or words. */
export const sentAppIcon = (from: string | undefined, kind: SentIn["kind"] = "text"): string => ownApp(from)?.[1] ?? (kind === "page" ? "globe" : "send");

/**
 * A short id for one send into one pane, letters and digits: the same words from the same app into the same pane give the same
 * id. View params come back with a restored layout long after the press, and an intent carries no id of its own, so a receiver
 * that acts at once keeps these to act once.
 */
export function sentId(pane: string, params: unknown): string {
  const p = rec(params);
  let text = "";
  try { text = JSON.stringify([pane, p?.from ?? null, p?.intent ?? null, p?.data ?? null]); } catch { text = pane; }
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ (c + (i & 0xff)), 0x5bd1e995) >>> 0;
    b = ((b << 13) | (b >>> 19)) >>> 0;
  }
  return `s${a.toString(36).padStart(7, "0")}${b.toString(36).padStart(7, "0")}`;
}
