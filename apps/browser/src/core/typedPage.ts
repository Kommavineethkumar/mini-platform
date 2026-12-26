// Keep what you type (Labs, `labsTyped`; docs/design/typed.md): what the Browser sends into the page and how it reads the answers.
// The page is not Mini's, and can replace anything the script uses, so every answer is checked here before use.
import source from "./typedPage.page.js?raw";
import { MAX_TEXT, MIN_TYPED, SUM_SIZE, type BoxMarks, type PageBox, type Peer } from "./typed";
import { newKey } from "./translatePage";

/** Safe inside a script, whatever the text: no tag can end it and no line separator can break it. */
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
let slim: string | null = null;
const script = () => (slim ??= source.replace(/^\s*(?:\/\/.*|\/\*\*[^\n]*\*\/)$/gm, "").replace(/\n+/g, "\n").trim());

export { newKey };
/** `doc`: this document's own name, so an answer from the page before it is never taken for one of this page. */
export const installScript = (key: string, doc: string): string => `(function(){try{return (${script()})(${json(key)},${json(doc)},${MIN_TYPED},${MAX_TEXT})===true}catch(e){return false}})()`;
/** What the Browser said of a box: its number, the way it was marked then, and whether its words are kept. */
export type Told = readonly [n: number, sig: number, yes: boolean];
type Calls = { tick: [told: readonly Told[]]; boxes: [sums: readonly number[], size: number]; put: [i: number, text: string, way: "paste" | "type"]; kept: [i: number, text: string]; stop: [] };
export const callScript = <C extends keyof Calls>(key: string, call: C, ...args: Calls[C]): string =>
  `(function(){try{var t=window[${json(key)}];return t?t.${call}(${args.map(json).join(",")}):null}catch(e){return null}})()`;

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const whole = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v < 1_000_000_000 ? v : -1);

function readPeer(v: unknown): Peer {
  const o = rec(v);
  return { type: text(o?.type, 20), auto: text(o?.auto, 80), name: text(o?.name, 80), id: text(o?.id, 80), label: text(o?.label, 100), hint: text(o?.hint, 80) };
}
function readMarks(v: unknown): BoxMarks | null {
  const o = rec(v), tag = o?.tag;
  if (!o || (tag !== "textarea" && tag !== "input" && tag !== "rich")) return null;
  return { tag, ...readPeer(o), mode: text(o.mode, 20), role: text(o.role, 20), nth: whole(o.nth) };
}

/** How a box ended, as the page's script saw it. "": the person is still in it. */
export type Ended = "" | "lost" | "sent" | "cleared" | "closed" | "gone";
const ENDS: readonly unknown[] = ["", "lost", "sent", "cleared", "closed", "gone"];
export interface TickBox { n: number; sig: number; end: Ended; sent: boolean; marks?: BoxMarks & { masked: boolean; peers: Peer[]; href: string }; text?: string; long?: boolean }
export interface Tick { doc: string; href: string; boxes: TickBox[] }
export function readTick(v: unknown): Tick | null {
  const o = rec(v);
  if (!o || typeof o.doc !== "string" || !Array.isArray(o.boxes)) return null;
  const boxes: TickBox[] = [];
  for (const raw of o.boxes.slice(0, 40)) {
    const b = rec(raw), n = whole(b?.n), sig = whole(b?.sig);
    if (!b || n < 1 || sig < 0 || !ENDS.includes(b.end) || boxes.some((x) => x.n === n)) continue;
    const box: TickBox = { n, sig, end: b.end as Ended, sent: b.sent === true };
    const m = rec(b.marks), marks = readMarks(m);
    if (m && marks) box.marks = { ...marks, masked: m.masked !== false, peers: (Array.isArray(m.peers) ? m.peers : []).slice(0, 40).map(readPeer), href: text(m.href, 4000) };
    else if (typeof b.text === "string") { box.text = b.text.slice(0, MAX_TEXT); box.long = b.long === true || b.text.length > MAX_TEXT; }
    else continue;
    boxes.push(box);
  }
  return { doc: o.doc.slice(0, 60), href: text(o.href, 4000), boxes };
}

export interface Found { doc: string; boxes: PageBox[]; shown: number[] }
export function readBoxes(v: unknown): Found | null {
  const o = rec(v);
  if (!o || typeof o.doc !== "string" || !Array.isArray(o.boxes)) return null;
  const boxes: PageBox[] = [];
  for (const raw of o.boxes.slice(0, 40)) {
    const b = rec(raw), marks = readMarks(b), i = whole(b?.i), len = whole(b?.len);
    if (marks && i >= 0 && i < 40 && len >= 0 && !boxes.some((x) => x.i === i)) boxes.push({ ...marks, i, len });
  }
  return { doc: o.doc.slice(0, 60), boxes, shown: (Array.isArray(o.shown) ? o.shown.slice(0, 200) : []).filter((n): n is number => typeof n === "number") };
}

export type Went = "ok" | "gone" | "busy" | "lost";
export function readPut(v: unknown): { went: Went; n: number } {
  const o = rec(v), went = o?.went;
  return { went: went === "ok" || went === "busy" || went === "lost" ? went : "gone", n: whole(o?.n) };
}
export const boxesScript = (key: string, sums: readonly number[]): string => callScript(key, "boxes", sums, SUM_SIZE);
