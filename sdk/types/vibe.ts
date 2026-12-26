// What a vibe check says of an app (docs/design/builder-styles.md): Builder makes one, Mini's Share window and its review show
// one, and so does the Portal app. The portal keeps it in the same form (crates/mini-portal/src/service/vibe.rs `clean_result`).
// Pure: words and types.

export type VibeState = "ok" | "off" | "unsure";
export type VibeVerdict = "clear" | "look" | "unchecked";
export interface VibeItem {
  rule: string;
  state: VibeState;
  /** One plain sentence, for a rule that is not kept or not sure. */
  why?: string;
  /** Words of the app that show it. */
  where?: string;
  by: "measured" | "model";
}
export interface VibeResult {
  verdict: VibeVerdict;
  style: { id: string; name: string };
  items: VibeItem[];
  /** Why it was not checked. */
  reason?: string;
}
/** One that was kept with a request: who looked, and what whoever shared it says about it. */
export interface KeptVibe extends VibeResult { kind: "maker" | "admin" | "bot"; by?: { id?: string; name?: string } | null; botName?: string; note?: string; at?: number; confirmed?: boolean }

export type VibeMode = "off" | "maker" | "admin" | "bot";
/** What a place asks for before an app is shared there. */
export interface VibeRule { mode: VibeMode; bot?: string; botName?: string; whenClear?: "publish" | "wait"; /** Only an app that passes is shared, whoever shares it. */ mustPass?: true }
/** A listing's `vibe`, as the portal says it. */
export interface ListingVibe { check?: VibeRule; waitsFor?: "bot" | "admin"; checks: KeptVibe[]; /** Why the bot left a request to an admin. */ held?: string; /** Where only apps that pass are shared: whether this one does. */ passes?: boolean; guide?: { id: string; name?: string } }

const WORDS = { clear: "Clear", look: "Worth a look", unchecked: "Not checked" } as const satisfies Record<VibeVerdict, string>;
export const verdictWord = (v: VibeVerdict): string => WORDS[v];

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, most: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, most) : "");

/** A result from somewhere else. Null when it is none. One with nothing in it was no check, whatever it calls itself. */
export function readVibe(raw: unknown): VibeResult | null {
  if (!isRecord(raw)) return null;
  const items = (Array.isArray(raw.items) ? raw.items : []).filter(isRecord).slice(0, 40).flatMap((i): VibeItem[] => {
    const rule = text(i.rule, 200), why = text(i.why, 300), where = text(i.where, 160);
    return rule ? [{ rule, state: i.state === "ok" || i.state === "off" ? i.state : "unsure", by: i.by === "measured" ? "measured" : "model", ...(why ? { why } : {}), ...(where ? { where } : {}) }] : [];
  });
  const style = isRecord(raw.style) ? raw.style : {}, reason = text(raw.reason, 300);
  const verdict: VibeVerdict = raw.verdict === "unchecked" || !items.length ? "unchecked" : raw.verdict === "clear" && items.every((i) => i.state === "ok") ? "clear" : "look";
  return { verdict, style: { id: text(style.id, 60), name: text(style.name, 40) }, items, ...(reason ? { reason } : {}) };
}

export function readListingVibe(raw: unknown): ListingVibe | null {
  if (!isRecord(raw) || !Array.isArray(raw.checks)) return null;
  const checks = raw.checks.flatMap((c): KeptVibe[] => {
    const r = readVibe(c);
    if (!r || !isRecord(c)) return [];
    const note = text(c.note, 500), botName = text(c.botName, 80), by = isRecord(c.by) ? { id: text(c.by.id, 80), name: text(c.by.name, 80) } : null;
    return [{ ...r, kind: c.kind === "bot" || c.kind === "admin" ? c.kind : "maker", by, ...(note ? { note } : {}), ...(botName ? { botName } : {}), ...(typeof c.at === "number" ? { at: c.at } : {}), confirmed: c.confirmed === true }];
  });
  const check = isRecord(raw.check) ? raw.check : null, held = text(raw.held, 40);
  return {
    checks,
    ...(check && (["off", "maker", "admin", "bot"] as unknown[]).includes(check.mode) ? { check: { mode: check.mode as VibeMode, ...(typeof check.bot === "string" ? { bot: check.bot } : {}), ...(typeof check.botName === "string" ? { botName: check.botName } : {}), ...(check.whenClear === "publish" || check.whenClear === "wait" ? { whenClear: check.whenClear } : {}), ...(check.mustPass === true ? { mustPass: true as const } : {}) } } : {}),
    ...(raw.waitsFor === "bot" || raw.waitsFor === "admin" ? { waitsFor: raw.waitsFor } : {}),
    ...(held ? { held } : {}),
    ...(typeof raw.passes === "boolean" ? { passes: raw.passes } : {}),
    ...(isRecord(raw.guide) && typeof raw.guide.id === "string" ? { guide: { id: raw.guide.id, ...(typeof raw.guide.name === "string" ? { name: raw.guide.name } : {}) } } : {}),
  };
}

/** What is shown first: what is not kept, then what is not sure, then the rest. */
export const inOrder = (items: readonly VibeItem[]): VibeItem[] => (["off", "unsure", "ok"] as const).flatMap((s) => items.filter((i) => i.state === s));

/** "1 to look at, 2 not sure", for a row. */
export function countLine(r: Pick<VibeResult, "verdict" | "items" | "reason">): string {
  if (r.verdict === "unchecked") return r.reason ?? "The rules were not checked.";
  const n = (s: VibeState) => r.items.filter((i) => i.state === s).length, off = n("off"), unsure = n("unsure");
  if (!off && !unsure) return r.items.length === 1 ? "It keeps to the one rule" : `It keeps to all ${r.items.length} rules`;
  return [off ? `${off} to look at` : "", unsure ? `${unsure} not sure` : ""].filter(Boolean).join(", ");
}

/** Who looked and what it was held against, for the line over a result. */
export const lookedAt = (c: KeptVibe): string =>
  `${c.kind === "bot" ? c.botName || "A bot" : c.by?.name || (c.kind === "maker" ? "Whoever shared it" : "An admin")} checked it${c.style.name ? ` against ${c.style.name}` : ""}.`;

/** Why a bot left an app to an admin, in a sentence. Undefined for a plain one, which the result says by itself. */
export function heldWords(held: string | undefined, bot = "The bot"): string | undefined {
  switch (held) {
    case "access": return `${bot} found nothing to change, but the app can reach something new. Letting it do that is yours to decide.`;
    case "refused": return `${bot} found nothing to change, but an admin said no to this app before.`;
    case "required": return `${bot} found nothing to change, but everyone here would get this app. That is yours to decide.`;
    case "own": return `${bot} found nothing to change, but its owner made this app, so someone else decides.`;
    case "wait": return `${bot} found nothing to change. It is yours to share.`;
    case "failed": return `${bot} sent it back: only apps that pass can be shared there.`;
    default: return undefined;
  }
}

/** Whether nobody can let the app in as it is: the place shares only apps that pass, and this one has not. */
export const mustPassFirst = (v: ListingVibe | null | undefined): boolean => v?.check?.mustPass === true && v.passes !== true;

/** What an admin asks for with their no, from the last check that found something. Empty when none did. */
export function toChange(v: ListingVibe | null | undefined): string {
  const last = v?.checks.find((c) => c.verdict === "look");
  return last ? `To change first: ${inOrder(last.items).filter((i) => i.state !== "ok").slice(0, 3).map((i) => i.why ? `${i.rule} (${i.why.replace(/[.\s]+$/, "")})` : i.rule).join("; ")}.` : "";
}

/** What an admin's yes says of the check: that the app is clear, or that they let it in without one. Undefined where none is asked. */
export function yesSays(v: ListingVibe | null): "cleared" | "skipped" | undefined {
  if (v?.check?.mode !== "admin" && v?.check?.mode !== "bot") return undefined;
  return v.checks.some((c) => c.verdict !== "unchecked") ? "cleared" : "skipped";
}
