// The small pieces the outline and the table share: a value in a few words, found words lit, and the clipboard.
import type { ComponentChildren } from "preact";
import { Icon } from "../components";
import { isColour, readableTime } from "./jsonHints";
import { countWords, holds, jsonKind, type JsonTree, keyOf, plainWords, rawOf, tellingOf, textOf } from "./jsonTree";

/** What a host says about one row, such as a check that passed or failed. */
export interface JsonMark { tone: "ok" | "bad"; text: string }

/** `text` with each place that holds `words` lit. A place past `most` characters is brought into view with what is around it. */
export function Lit({ text, words, most }: { text: string; words: string; most?: number }): ComponentChildren {
  let shown = text;
  if (most !== undefined && text.length > most) {
    const at = words ? text.toLowerCase().indexOf(words.toLowerCase()) : -1;
    const from = at > most - words.length ? Math.max(0, at - 24) : 0;
    shown = `${from ? "…" : ""}${text.slice(from, from + most)}${from + most < text.length ? "…" : ""}`;
  }
  if (!words) return <>{shown}</>;
  const out: ComponentChildren[] = [];
  let last = 0;
  for (const m of shown.matchAll(plainWords(words))) { out.push(shown.slice(last, m.index), <mark key={m.index}>{m[0]}</mark>); last = m.index + m[0].length; }
  out.push(shown.slice(last));
  return <>{out}</>;
}

export const CLIP = 200;
const oneLine = (s: string): string => s.replace(/\s*\r?\n\s*/g, " ↵ ").replace(/\t/g, " ");

/** A simple value on one line. Its kind shows by shape: words have quotes, numbers and the rest have none. */
export function Simple({ t, node, words = "", most = CLIP, bare }: { t: JsonTree; node: number; words?: string; most?: number; /** Without the quotes, where a column already says what it holds. */ bare?: boolean }) {
  const kind = jsonKind(t, node);
  if (kind !== "string") return <span class={`jv-v jv-${kind}`}><Lit text={rawOf(t, node)} words={words} /></span>;
  const len = t.end[node] - t.start[node];
  const text = oneLine(textOf(t, node, words && len < 200_000 ? Number.POSITIVE_INFINITY : most + 1));
  const q = !bare && <span class="jv-q" aria-hidden="true">"</span>;
  return <span class="jv-v jv-string">{len < 48 && isColour(text) && <span class="jv-swatch" style={{ background: text }} aria-hidden="true" />}{q}{text ? <Lit text={text} words={words} most={most} /> : bare ? <span class="jv-none">empty</span> : null}{q}</span>;
}

/** The readable form of a date or time, beside the value itself. */
export function TimeHint({ t, node }: { t: JsonTree; node: number }) {
  const kind = jsonKind(t, node);
  if (kind !== "string" && kind !== "number" || t.end[node] - t.start[node] > 42) return null;
  const said = readableTime(kind, kind === "string" ? textOf(t, node) : rawOf(t, node), keyOf(t, node));
  return said ? <span class="jv-hint" title="In your own time zone">{said}</span> : null;
}

/** What a folded object or list holds, in words. */
export function Inside({ t, node, open, words = "", most = 3, brief }: { t: JsonTree; node: number; open?: boolean; words?: string; most?: number; /** Without "and 3 more", where room is short. */ brief?: boolean }) {
  const told = open ? [] : tellingOf(t, node, most), object = jsonKind(t, node) === "object";
  const rest = t.count[node] - told.length;
  if (!told.length) return <span class="jv-count">{countWords(t, node)}</span>;
  return <span class={object ? "jv-inside" : "jv-inside jv-few"}>
    {told.map((c, i) => <span key={c} class="jv-tell">{object && <span class="jv-tk">{keyOf(t, c)}</span>}<Simple t={t} node={c} words={words} most={48} bare />{!object && i < told.length - 1 && ","}</span>)}
    {rest > 0 && !brief && <span class="jv-count">and {rest.toLocaleString("en-US")} more</span>}
  </span>;
}

export function Mark({ mark, brief }: { mark: JsonMark; brief?: boolean }) {
  return <span class="jv-mark" data-tone={mark.tone} title={mark.text}><Icon name={mark.tone === "ok" ? "check" : "x"} size={12} />{brief ? <span class="sr-only">{mark.text}</span> : <span class="jv-mark-t">{mark.text}</span>}</span>;
}

/** The same row in words, for a screen reader. */
export function spoken(t: JsonTree, node: number, mark?: JsonMark, twice?: boolean): string {
  const key = keyOf(t, node) ?? (node === t.root ? "" : t.parent[node] === 0 ? `line ${t.order[node] + 1}` : `item ${t.order[node]}`);
  const kind = jsonKind(t, node);
  const value = holds(t, node) ? countWords(t, node) : kind === "string" ? oneLine(textOf(t, node, 160)) || "empty text" : rawOf(t, node);
  return `${key ? `${key}: ` : ""}${value}${twice ? ", same name twice" : ""}${mark ? `, ${mark.text}` : ""}`;
}

/** Puts text on the clipboard, the way a frame that may not use the newer one still can, and else that way. Focus stays where it was. */
export async function copyWords(text: string): Promise<boolean> {
  const was = document.activeElement;
  try {
    const area = document.createElement("textarea");
    area.value = text; area.style.position = "fixed"; area.style.opacity = "0";
    document.body.append(area);
    area.focus({ preventScroll: true });
    area.select();
    const done = document.execCommand("copy");
    area.remove();
    if (done) return true;
  } catch { /* not here: try the newer way */ } finally { if (was instanceof HTMLElement) was.focus({ preventScroll: true }); }
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
