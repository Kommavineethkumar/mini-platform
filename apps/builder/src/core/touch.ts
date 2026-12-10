// What it can touch in Builder (Labs, core setting `labs.touch`; design hub portal.html#touch: "The same map shows on
// install, update, Builder (what you will ask), Portal approvals and App settings"; LABS-BUILT.md "What it can touch").
// The switch is a core setting an app cannot read, so the shell tells Builder whether it is on (`labs.touch {on}`,
// ui/shell/src/frame/touchPortal.ts); until it does, the composer keeps today's list of install-review lines.
//
// With the lab on, the draft's permissions are drawn as the same tiles a person sees when they install
// (sdk/types/touchAreas.ts), lit for what the draft asks, amber when sensitive, with one plain sentence per lit tile from the
// capability table the install review reads. Builder adds what only it knows: which tiles the code reaches for. A tile the
// code uses that the draft does not ask for is marked "Not asked" (those calls fail), and a lit tile the code does not use
// yet is marked "Not used yet". It only shows: no tile can be pressed, and the permission toggles stay where they were.
import { useEffect, useState } from "preact/hooks";
import type { CapInfo } from "@mini/types";
import { TOUCH_AREAS } from "@mini/types/touchAreas";
import { AUTO_GRANTED, review } from "./capabilities";
import type { CapDraft } from "./types";

/** The command the shell sends (the same name as `TOUCH_COMMAND` in the shell). */
export const TOUCH_COMMAND = "labs.touch";

let on = false;
const subs = new Set<(v: boolean) => void>();

/** Whether the shell said What it can touch is on. */
export const touchOn = (): boolean => on;

/** Set the lab's state (the shell's word; tests). */
export function setTouch(v: boolean): void {
  if (v === on) return;
  on = v;
  for (const f of subs) f(v);
}

/** Listen for the shell's word on the lab. Returns the unsubscribe. Safe to call before the handshake. */
export function watchTouch(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== TOUCH_COMMAND) return;
    const args = cmd.args as { on?: unknown } | undefined;
    setTouch(args?.on === true);
  });
}

/** The lab's state in a component, redrawn when the shell changes it. */
export function useTouch(): boolean {
  const [v, set] = useState(on);
  useEffect(() => {
    set(on);
    subs.add(set);
    return () => { subs.delete(set); };
  }, []);
  return v;
}

// ---------------------------------------------------------------- the map's model

/** A sidebar slot is not access to anything; the shell's map leaves it off too. */
const NOT_ACCESS: ReadonlySet<string> = new Set(["shell.sidebar"]);

export interface DraftTile {
  id: string;
  name: string;
  icon: string;
  /** Lit: the draft asks for it. Dim: out of reach. */
  state: "lit" | "dim";
  /** Sensitive and lit. */
  amber: boolean;
  /** Mini allows it without asking the person. */
  automatic: boolean;
  /** Lit, and the code does not reach for it yet. */
  unused: boolean;
  /** Dim, and the code reaches for it: those calls fail until the draft asks. */
  missing: boolean;
  info: CapInfo;
  reason?: string;
}
export interface DraftArea { id: string; name: string; tiles: DraftTile[] }

/** Every fixed tile, lit or dim for what the draft asks; asked-for or used capabilities with no tile go under "Other". */
export function draftAreas(caps: readonly CapDraft[], used: readonly string[]): DraftArea[] {
  const asked = new Map(caps.filter((c) => !NOT_ACCESS.has(c.id)).map((c) => [c.id, c]));
  const uses = new Set(used.filter((id) => !NOT_ACCESS.has(id)));
  const tile = (d: { id: string; name: string; icon: string }): DraftTile => {
    const c = asked.get(d.id);
    const lit = Boolean(c);
    const info = review(c ?? { id: d.id });
    const reason = c?.reason?.trim();
    return {
      ...d, state: lit ? "lit" : "dim", amber: lit && info.sensitive, automatic: lit && AUTO_GRANTED.includes(d.id),
      unused: lit && !uses.has(d.id), missing: !lit && uses.has(d.id), info, reason: reason || undefined,
    };
  };
  const known = new Set(TOUCH_AREAS.flatMap((a) => a.tiles.map((t) => t.id)));
  const areas: DraftArea[] = TOUCH_AREAS.map((a) => ({ id: a.id, name: a.name, tiles: a.tiles.map(tile) }));
  const other = [...new Set([...asked.keys(), ...uses])].filter((id) => !known.has(id));
  if (other.length) areas.push({ id: "other", name: "Other", tiles: other.map((id) => tile({ id, name: review({ id }).title, icon: "box" })) });
  return areas;
}

/** "Vault", "Vault and Files", "Vault, Files and Git". */
export const andList = (xs: readonly string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
/** A tile name inside a sentence: "Its own storage" reads "its own storage"; names like "AI models" keep their case. */
const inSentence = (name: string): string => (/^Its own /.test(name) ? `i${name.slice(1)}` : name);
const lower = (s: string) => (s && !/^[A-Z]{2}/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const bare = (s: string) => s.replace(/[.\s]+$/, "");
const lit = (areas: readonly DraftArea[]) => areas.flatMap((a) => a.tiles).filter((t) => t.state === "lit");

/** One line of "In plain words" for a lit tile: "Snippets could open terminal sessions on this Mac." and its notes. */
export interface PlainLine { id: string; text: string; notes: string[]; amber: boolean; unused: boolean }

export function plainLines(appName: string, areas: readonly DraftArea[]): PlainLine[] {
  return lit(areas).map((t) => {
    const notes: string[] = [];
    if (t.amber) notes.push("Sensitive");
    if (t.automatic) notes.push("Mini allows this without asking");
    if (t.unused) notes.push("The code does not use it yet");
    notes.push(t.reason ? `Why: ${bare(t.reason)}` : "No reason yet. People read one at install");
    return { id: t.id, text: `${appName} could ${bare(lower(t.info.sentence))}.`, notes, amber: t.amber, unused: t.unused };
  });
}

/** The words a screen reader hears for a tile after its name. */
export function tileWords(t: DraftTile): string {
  if (t.state === "dim") return t.missing ? "Not asked. The code uses it, so those calls will fail." : "Out of reach.";
  const parts = [`${bare(t.info.sentence)}.`];
  if (t.amber) parts.push("Sensitive.");
  if (t.automatic) parts.push("Automatic.");
  if (t.unused) parts.push("Not used by the code yet.");
  return parts.join(" ");
}

/** The line above the map: what a person will read it can reach, and what is sensitive. */
export function summaryLine(areas: readonly DraftArea[]): string {
  const tiles = lit(areas);
  if (!tiles.length) return "It asks for nothing beyond the basics.";
  const names = tiles.map((t) => inSentence(t.name));
  const amber = tiles.filter((t) => t.amber).map((t) => inSentence(t.name));
  const reach = `It could reach ${andList(names)}. Nothing else.`;
  return amber.length ? `${reach} Sensitive: ${andList(amber)}.` : `${reach} None of it is sensitive.`;
}

/** What the code and the asks disagree on, in up to two sentences; empty when they agree. */
export function codeLines(areas: readonly DraftArea[]): string[] {
  const tiles = areas.flatMap((a) => a.tiles);
  const missing = tiles.filter((t) => t.missing).map((t) => inSentence(t.name));
  const unused = tiles.filter((t) => t.unused && !t.automatic).map((t) => inSentence(t.name));
  const out: string[] = [];
  if (missing.length) out.push(`The code uses ${andList(missing)} but the app does not ask for ${missing.length === 1 ? "it" : "them"}, so those calls will fail.`);
  if (unused.length) out.push(`It asks for ${andList(unused)}, which the code does not use yet. People are asked about ${unused.length === 1 ? "it" : "them"} anyway.`);
  return out;
}
