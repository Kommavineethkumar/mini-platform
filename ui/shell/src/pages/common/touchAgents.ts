// "What it can touch", agents on the map (round twenty-seven). Settings, Privacy and data already shows what every
// installed app can reach; an agent's standing yes (a line in the Trust ledger: an "Always allow" rule, a task yes, a
// guest's pane scope, a harness's "Allow for this conversation") lets the Agent, a guest or a harness reach part of Mini
// or this computer without asking first. This file puts those lines on the same tiles. Pure data over the ledger's lines:
// it only reads, and nothing here can make a line or widen one. PrivacyTouch.tsx draws it, with Revoke and Undo only
// where the host can put the very same line back (TRUST-HOST.md, restore).
import type { TrustLine } from "../../state/trustModel";
import { isConnectionLine, isHarnessLine } from "../settings/trustLogic";
import { clock, dayHeading } from "./format";
import { TOUCH_AREAS, andList, tileName, type TouchLine } from "./touchMap";

const KNOWN: readonly string[] = TOUCH_AREAS.flatMap((a) => a.tiles.map((t) => t.id));

/** Who a line lets act, as the map names it: Mini's own Agent, a guest or harness by its own name, or anyone. */
export type AgentKind = "agent" | "external" | "harness" | "any";
const AGENT_KINDS: ReadonlySet<string> = new Set<AgentKind>(["agent", "external", "harness", "any"]);

/**
 * The tile a line's action reaches. A capability call (`cap:vault.fill`, `cap:host.fs.*`) reaches its capability's tile,
 * the longest known id first; an app's action (`mail.send.v1`, `notes.*`, `*`) is another app's action. A harness's own
 * tools (`Bash(ls:*)`, `Edit`) are not Mini's: they reach this computer by what kind of step they are, or nothing the
 * map can show. `undefined`: no tile (the line is left off the map, never guessed onto one).
 */
export function tileOfLine(l: Pick<TrustLine, "action" | "kind" | "source" | "who">): string | undefined {
  const action = (l.action ?? "").trim();
  if (l.source === "harness" || l.who.kind === "harness") {
    if (l.kind === "run") return "host.process";
    if (l.kind === "edit" || l.kind === "delete") return "host.fs";
    if (l.kind === "site") return "net.fetch";
    return undefined;
  }
  if (action.startsWith("cap:")) {
    const rest = action.slice(4).replace(/\.?\*$/, "");
    if (!rest) return undefined;
    const known = KNOWN.filter((k) => rest === k || rest.startsWith(`${k}.`)).sort((a, b) => b.length - a.length)[0];
    if (known) return known;
    const dot = rest.lastIndexOf(".");
    return dot > 0 ? rest.slice(0, dot) : rest;
  }
  if (!action) return undefined;
  return "actions.invoke";
}

/** One agent's standing yes on one tile. */
export interface AgentHold {
  line: TrustLine;
  cap: string;
  kind: AgentKind;
  /** "Agent", "Claude Code", "Anyone". */
  name: string;
  /**
   * `undo`: Revoke here, and Undo puts the very same line back. `ledger`: striking it ends something that can't come back
   * (a harness's conversation), so it is struck in the Trust ledger, where that is said first. `locked`: an organisation set it.
   */
  revoke: "undo" | "ledger" | "locked";
}

/** A line the map counts: a yes that applies now, given to an agent, a guest, a harness or anyone (never an app's own grant). */
export function isAgentYes(l: TrustLine): boolean {
  if (l.decision !== "allow" || (l.status !== "active" && l.status !== "expiring")) return false;
  if (l.source === "vouch" || l.source === "app" || isConnectionLine(l)) return false;
  return AGENT_KINDS.has(l.who.kind);
}

const nameOf = (l: TrustLine): string => {
  if (l.who.kind === "agent") return "Agent";
  if (l.who.kind === "any") return "Anyone";
  const n = l.who.name?.trim() || (l.who.kind === "harness" ? "An agent" : "An external agent");
  return n.charAt(0).toUpperCase() + n.slice(1);
};

/** How a press on Revoke works for a line, if the map offers one at all. */
export function revokeOf(l: TrustLine): AgentHold["revoke"] {
  if (l.locked || l.revocable === "admin-only") return "locked";
  if (!l.fromHost || l.revocable !== "now" || isHarnessLine(l)) return "ledger";
  return "undo";
}

/** Every agent yes that applies now, by the tile it reaches, each tile's holds sorted by name. Reads only. */
export function agentHolds(lines: readonly TrustLine[]): Record<string, AgentHold[]> {
  const out: Record<string, AgentHold[]> = {};
  for (const l of lines) {
    if (!isAgentYes(l)) continue;
    const cap = tileOfLine(l);
    if (!cap || cap === "shell.sidebar") continue;
    const list = out[cap] ?? [];
    list.push({ line: l, cap, kind: l.who.kind as AgentKind, name: nameOf(l), revoke: revokeOf(l) });
    out[cap] = list;
  }
  for (const hs of Object.values(out)) hs.sort((a, b) => a.name.localeCompare(b.name) || a.line.id.localeCompare(b.line.id));
  return out;
}

/** The names on a tile, once each: "Agent", "Agent and Claude Code". */
export const agentNames = (hs: readonly AgentHold[] | undefined): string[] => [...new Set((hs ?? []).map((h) => h.name))];

/**
 * The map's lines with the agents' tiles folded in: a tile no app reaches but an agent may use without asking is lit too,
 * so the map never shows less than can be reached. An app's own line is kept as it is.
 */
export function withAgentLines(appLines: readonly TouchLine[], holds: Readonly<Record<string, readonly AgentHold[]>>): TouchLine[] {
  const have = new Set(appLines.map((l) => l.id));
  const extra = Object.keys(holds).filter((id) => holds[id]?.length && !have.has(id)).sort().map((id) => ({ id, on: true }));
  return [...appLines, ...extra];
}

/** The sentence under the apps' summary: which areas agents may use without asking, or nothing when none. */
export function agentSummary(holds: Readonly<Record<string, readonly AgentHold[]>>): string[] {
  const caps = KNOWN.filter((id) => holds[id]?.length).concat(Object.keys(holds).filter((id) => !KNOWN.includes(id) && holds[id]?.length).sort());
  if (!caps.length) return [];
  const names = [...new Set(caps.flatMap((id) => agentNames(holds[id])))];
  const who = names.length === 1 ? names[0] : "Agents";
  const tiles = caps.map((id) => tileName(id));
  return [`${who} may use ${andList(tiles)} without asking you first, from yeses you gave. Press a lit area to see them.`];
}

/** The op a capability line allows, in words: `cap:vault.fill` → "fill", `cap:host.fs.*` → "anything". */
function opOf(l: TrustLine, cap: string): string {
  if (!l.action.startsWith("cap:")) return "";
  const rest = l.action.slice(4);
  if (rest === cap || rest === `${cap}.*` || rest === `${cap}*`) return "anything";
  return rest.startsWith(`${cap}.`) ? rest.slice(cap.length + 1).replace(/\.\*$/, "") : "";
}

const lowerFirst = (s: string): string => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** What the hold lets it do without asking, as the row's first line. */
export function holdWhat(h: AgentHold): string {
  const op = opOf(h.line, h.cap);
  const where = h.line.whereLabel && h.line.whereLabel !== "Anywhere" ? ` in ${h.line.whereLabel}` : "";
  if (op === "anything") return `Can use ${tileName(h.cap)} without asking${where}.`;
  if (op) return `Can ${op} with ${tileName(h.cap)} without asking${where}.`;
  // An app's action or a harness's tool: the ledger's own sentence says exactly what was allowed.
  return `${h.line.sentence.replace(/[.\s]+$/, "")} without asking.`;
}

/** How long it lasts and how much it was used, as the row's notes. */
export function holdNotes(h: AgentHold, now = Date.now()): string {
  const l = h.line;
  const out: string[] = [];
  const scope = l.scope?.label;
  if (isHarnessLine(l)) out.push("Ends with the conversation.");
  else if (l.endsWith === "task") out.push(`${scope || "This task"} only.`);
  else if (l.expiresAt !== null) out.push(`Ends ${lowerFirst(dayHeading(l.expiresAt, now))}, ${clock(l.expiresAt)}.`);
  else out.push("No end date.");
  if (typeof l.uses === "number" && l.uses > 0) {
    const last = typeof l.lastUsedAt === "number" ? `, last ${lowerFirst(dayHeading(l.lastUsedAt, now))}, ${clock(l.lastUsedAt)}` : "";
    out.push(`Used ${l.uses} ${l.uses === 1 ? "time" : "times"}${last}.`);
  } else if (typeof l.uses === "number") out.push("Not used yet.");
  if (h.revoke === "locked") out.push(`Set by ${l.locked?.orgName ?? "your organisation"}.`);
  else if (h.revoke === "ledger") out.push(isHarnessLine(l) ? "Striking it ends the agent, so do it from the Trust ledger." : "Strike it from the Trust ledger.");
  return out.join(" ");
}

/** What a revoke says, and what its Undo says once the line is back. */
export const agentRevokedText = (h: Pick<AgentHold, "name" | "cap">): string => `${h.name} will ask before it uses ${tileName(h.cap)} again`;
export const agentRestoredText = (h: Pick<AgentHold, "name" | "cap">): string => `Put back. ${h.name} can use ${tileName(h.cap)} without asking`;

// ---------------------------------------------------------------- ask me first for all of it

/**
 * Round thirty-seven, "Ask me first for all of it" (portal.html#touch, Installed: "Don't allow any of it ... Undo for 10
 * minutes"). One press strikes every agent yes the map can revoke with Undo, so each agent asks before it uses any of
 * those areas again. It never makes or widens a line: `strike` holds only lines that apply now and whose very same line the
 * host puts back (`revoke: "undo"`). A harness's yes (striking it ends the agent) and an organisation's are left, in `stay`,
 * and said in words, so the press never claims more than it did.
 */
export interface AskFirstPlan { strike: AgentHold[]; stay: AgentHold[] }

/** The undo window for the whole press, as the hub gives it. Each line can still be restored from the Trust ledger after. */
export const ASK_FIRST_UNDO_MS = 10 * 60_000;

/** What one press would strike and what it leaves, once each by line, in map order. Reads only. */
export function askFirstPlan(holds: Readonly<Record<string, readonly AgentHold[]>>): AskFirstPlan {
  const order = KNOWN.filter((id) => holds[id]?.length).concat(Object.keys(holds).filter((id) => !KNOWN.includes(id)).sort());
  const seen = new Set<string>();
  const strike: AgentHold[] = [];
  const stay: AgentHold[] = [];
  for (const id of order) {
    for (const h of holds[id] ?? []) {
      if (seen.has(h.line.id)) continue;
      seen.add(h.line.id);
      (h.revoke === "undo" ? strike : stay).push(h);
    }
  }
  return { strike, stay };
}

const yeses = (n: number): string => (n === 1 ? "1 yes" : `${n} yeses`);
const areasOf = (hs: readonly AgentHold[]): string[] => [...new Set(hs.map((h) => tileName(h.cap)))];
const whoOf = (hs: readonly AgentHold[]): { who: string; one: boolean } => {
  const names = [...new Set(hs.map((h) => h.name))];
  return names.length === 1 ? { who: names[0] ?? "Agent", one: true } : { who: "Agents", one: false };
};

/** The button's full name for screen readers: what it strikes and that it can be undone. */
export function askFirstLabel(p: AskFirstPlan): string {
  return `Revoke ${yeses(p.strike.length)} so agents ask before they use ${andList(areasOf(p.strike))}. You can undo it for 10 minutes.`;
}

/** What is left after the press, with why each one is not struck here. Empty when nothing stays. */
export function askFirstStayText(stay: readonly AgentHold[]): string {
  if (!stay.length) return "";
  const why = (h: AgentHold): string => {
    if (h.revoke === "locked") return `set by ${h.line.locked?.orgName ?? "your organisation"}`;
    return isHarnessLine(h.line) ? "striking it ends the agent, so do it from the Trust ledger" : "strike it from the Trust ledger";
  };
  const items = stay.map((h) => `${h.name} on ${tileName(h.cap)} (${why(h)})`);
  return `${stay.length === 1 ? "This leaves 1 yes" : `This leaves ${stay.length} yeses`}: ${andList(items)}.`;
}

/** What the press says once it struck these lines. */
export function askFirstStruckText(struck: readonly AgentHold[]): string {
  const { who, one } = whoOf(struck);
  return `${who} will ask before ${one ? "it uses" : "they use"} ${andList(areasOf(struck))}. ${yeses(struck.length)} revoked.`;
}

/** What its Undo says: every line back, or how many and why the rest could not come back. */
export function askFirstRestoredText(back: readonly AgentHold[], of: number, refusal?: string): string {
  if (!back.length) return `Nothing was put back. ${refusal ?? ""}`.trim();
  const { who } = whoOf(back);
  const head = back.length === of ? `Put back ${yeses(of)}.` : `Put back ${back.length} of ${yeses(of)}.`;
  const tail = `${who} can use ${andList(areasOf(back))} without asking again.`;
  return [head, tail, back.length === of ? "" : refusal ?? ""].filter(Boolean).join(" ");
}
