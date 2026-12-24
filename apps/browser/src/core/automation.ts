// Pure helpers for the page-automation actions (CONTRACT § 3.1.1): what a snapshot looks like, how refs are remembered and
// re-found after the page changed, which fields the agent never fills, and how long it may wait. No DOM, no host calls.

export interface SnapNode {
  ref: string; role: string; name: string;
  value?: string; checked?: boolean | "mixed"; selected?: boolean; expanded?: boolean; disabled?: boolean; focused?: boolean; required?: boolean;
  level?: number; href?: string; placeholder?: string;
  children?: string[]; bounds?: { x: number; y: number; w: number; h: number };
}
export interface SnapFrame { frameId: string; parentId?: string; url: string; origin: string; crossOrigin: boolean }
export interface Snapshot { url: string; title: string; documentId: string; frames: SnapFrame[]; nodes: SnapNode[]; truncated: boolean }

/** `features.automation` of an engine (`GET /api/v1/engines`). Anything the host did not say is `undefined` = unknown. */
export interface Automation {
  snapshot?: boolean; trustedInput?: boolean; frames?: boolean; console?: boolean; network?: boolean | "full" | "timing";
  dialogs?: boolean; permissions?: boolean; auth?: boolean; fileChooser?: boolean; inspect?: boolean; isolatedWorld?: boolean;
}

const BOOLS = ["snapshot", "trustedInput", "frames", "console", "dialogs", "permissions", "auth", "fileChooser", "inspect", "isolatedWorld"] as const;
/** Read an `automation` block from engine features; undefined when the host sent none. Unknown values are dropped, not guessed. */
export function parseAutomation(raw: unknown): Automation | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: Automation = {};
  for (const k of BOOLS) if (typeof r[k] === "boolean") out[k] = r[k] as boolean;
  if (r.network === false || r.network === true || r.network === "full" || r.network === "timing") out.network = r.network;
  return out;
}

/** True only when the engine said it cannot. An engine that said nothing may still try (the op answers `unsupported` if it cannot). */
export const reportsUnsupported = (a: Automation | undefined, feature: keyof Automation): boolean => !!a && a[feature] === false;

// ---------------------------------------------------------------- roles

const INTERACTIVE = new Set([
  "button", "link", "textbox", "searchbox", "combobox", "listbox", "option", "checkbox", "radio", "switch", "slider", "spinbutton",
  "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "treeitem", "gridcell", "columnheader", "rowheader", "scrollbar",
]);
const LANDMARK = new Set(["heading", "main", "navigation", "banner", "contentinfo", "search", "form", "region", "dialog", "alertdialog", "alert", "status", "table", "list", "img", "article", "complementary"]);
export const isInteractive = (role: string) => INTERACTIVE.has(role);

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const q = (s: string) => JSON.stringify(s);

/** One short phrase for a node: `button “Sign in”`. */
export function describeNode(n: Pick<SnapNode, "role" | "name" | "placeholder" | "value">): string {
  const label = n.name || n.placeholder || "";
  return label ? `${n.role || "element"} “${clip(label.replace(/\s+/g, " "), 60)}”` : n.role || "element";
}

/** Line for the outline: `- button "Sign in" [ref=e12] [disabled]`. */
function line(n: SnapNode, depth: number): string {
  const parts = [`${"  ".repeat(Math.min(depth, 12))}- ${n.role || "generic"}`];
  if (n.name) parts.push(q(clip(n.name.replace(/\s+/g, " ").trim(), 120)));
  parts.push(`[ref=${n.ref}]`);
  if (n.level) parts.push(`[level=${n.level}]`);
  if (n.value) parts.push(`[value=${q(clip(n.value, 80))}]`);
  if (n.placeholder && !n.name) parts.push(`[placeholder=${q(clip(n.placeholder, 60))}]`);
  if (n.checked !== undefined) parts.push(n.checked === "mixed" ? "[mixed]" : n.checked ? "[checked]" : "[unchecked]");
  if (n.selected) parts.push("[selected]");
  if (n.expanded !== undefined) parts.push(n.expanded ? "[expanded]" : "[collapsed]");
  if (n.disabled) parts.push("[disabled]");
  if (n.focused) parts.push("[focused]");
  if (n.required) parts.push("[required]");
  if (n.href) parts.push(`[href=${clip(n.href, 140)}]`);
  return parts.join(" ");
}

export interface Outline { text: string; shown: number; total: number; truncated: boolean }

/**
 * The page as indented text, in document order: every node with a name, a value or a control role, plus headings and landmarks.
 * Unnamed wrappers are left out (their children keep their depth through the nearest shown ancestor). Bounded by `maxChars`
 * so the Agent, which cuts results at about 24,000 characters, gets whole lines and a clear note instead of a chopped one.
 */
export function outlineOf(nodes: readonly SnapNode[], opts: { maxChars?: number } = {}): Outline {
  const max = opts.maxChars ?? 18_000;
  const parent = new Map<string, string>();
  for (const n of nodes) for (const c of n.children ?? []) parent.set(c, n.ref);
  const shownRefs = new Set<string>();
  const wanted = (n: SnapNode) => !!(n.name || n.value || n.placeholder) || isInteractive(n.role) || LANDMARK.has(n.role);
  const depthOf = (ref: string) => { let d = 0, p = parent.get(ref); while (p && d < 40) { if (shownRefs.has(p)) d++; p = parent.get(p); } return d; };
  const lines: string[] = [];
  let chars = 0, shown = 0, truncated = false;
  for (const n of nodes) {
    if (!wanted(n)) continue;
    const l = line(n, depthOf(n.ref));
    if (chars + l.length + 1 > max) { truncated = true; break; }
    shownRefs.add(n.ref);
    lines.push(l); chars += l.length + 1; shown++;
  }
  return { text: lines.join("\n"), shown, total: nodes.length, truncated };
}

/** All the words a snapshot holds (names, values, placeholders), for scanning and for "wait for this text". */
export const textOfNodes = (nodes: readonly SnapNode[]): string =>
  nodes.map((n) => [n.name, n.value, n.placeholder].filter(Boolean).join(" ")).filter(Boolean).join("\n");

// ---------------------------------------------------------------- remembering refs

export interface RefIndex { documentId: string; url: string; nodes: SnapNode[]; byRef: Map<string, SnapNode>; at: number }
export const indexSnapshot = (s: Pick<Snapshot, "documentId" | "url" | "nodes">, at = Date.now()): RefIndex => ({
  documentId: s.documentId, url: s.url, nodes: s.nodes, byRef: new Map(s.nodes.map((n) => [n.ref, n] as const)), at,
});

const same = (a: SnapNode, b: SnapNode) => a.role === b.role && a.name === b.name;

/**
 * After `stale_ref`: the ref in a new snapshot that points at the same thing the old ref did, or null.
 * Role and name must match; when several nodes match, only a page that kept the same number of them is trusted to keep
 * their order. A guess is worse than asking: "Delete" next to "Delete" must not be mixed up.
 */
export function remapRef(oldIndex: RefIndex | undefined, oldRef: string, fresh: readonly SnapNode[]): string | null {
  const old = oldIndex?.byRef.get(oldRef);
  if (!oldIndex || !old || !(old.name || old.placeholder)) return null;
  const before = oldIndex.nodes.filter((n) => same(n, old));
  const after = fresh.filter((n) => same(n, old));
  if (after.length === 0) return null;
  if (after.length === 1) return after[0]!.ref;
  if (after.length !== before.length) return null;
  const at = before.findIndex((n) => n.ref === oldRef);
  return at >= 0 ? after[at]!.ref : null;
}

/**
 * The one element called `label` (its name, or a field's placeholder), of `role` when given: how a saved step finds its part again,
 * where a ref would be stale. White space is squeezed; anything else has to match. Two of them is no answer: a guess is worse.
 */
export function refByLabel(nodes: readonly SnapNode[], label: string, role?: string): { ref: string } | { found: number } {
  const tidy = (v: string | undefined) => (v ?? "").replace(/\s+/g, " ").trim();
  const want = tidy(label);
  const hits = nodes.filter((n) => (role ? n.role === role : isInteractive(n.role)) && !n.disabled && (tidy(n.name) || tidy(n.placeholder)) === want);
  const [only] = hits;
  return only && hits.length === 1 ? { ref: only.ref } : { found: hits.length };
}

// ---------------------------------------------------------------- fields the agent never fills

const PASSWORD = /pass\s*-?\s*(word|code|phrase)|\bpin\b|secret\s+(key|answer)/i;
const PAYMENT = /card\s*(number|num|no\b)|credit\s*card|debit\s*card|\bcvv\b|\bcvc\b|security\s+code|card\s+verification|expir(y|ation)\s*(date)?|\biban\b|routing\s+number|account\s+number|one[-\s]?time\s+(code|password)|verification\s+code|\botp\b|\b2fa\b/i;

/** Why the agent may not fill this field, or null. Same promise as the script path's Guard: no passwords, no payment details. */
export function sensitiveField(n: Pick<SnapNode, "role" | "name" | "placeholder"> | undefined): string | null {
  if (!n) return null;
  const label = `${n.name ?? ""} ${n.placeholder ?? ""}`;
  if (PASSWORD.test(label)) return "password field";
  if (PAYMENT.test(label)) return "payment or one-time-code field";
  return null;
}

// ---------------------------------------------------------------- waiting and scrolling

export const WAIT_MAX_SEC = 120;
export const WAIT_DEFAULT_SEC = 30;
/** Seconds to wait: the given number, clamped to 1 .. 120; the default when it is missing or not a number. */
export function waitSeconds(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return WAIT_DEFAULT_SEC;
  return Math.min(WAIT_MAX_SEC, Math.max(1, v));
}

export interface ScrollArgs { direction?: unknown; pages?: unknown; deltaX?: unknown; deltaY?: unknown }
const PAGE_PX = 600;
/** The wheel delta for a scroll request. Explicit deltas win; otherwise a direction in pages of 600 px (default: one page down). */
export function scrollDelta(a: ScrollArgs): { x: number; y: number } {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(-20000, Math.min(20000, v)) : undefined);
  const dx = num(a.deltaX), dy = num(a.deltaY);
  if (dx !== undefined || dy !== undefined) return { x: dx ?? 0, y: dy ?? 0 };
  const pages = Math.min(20, Math.max(0.1, num(a.pages) ?? 1));
  const px = Math.round(pages * PAGE_PX);
  switch (a.direction) {
    case "up": return { x: 0, y: -px };
    case "left": return { x: -px, y: 0 };
    case "right": return { x: px, y: 0 };
    case "top": return { x: 0, y: -20000 };
    case "bottom": return { x: 0, y: 20000 };
    default: return { x: 0, y: px };
  }
}

export const centerOf = (b: { x: number; y: number; w: number; h: number } | undefined) => (b && b.w > 0 && b.h > 0 ? { x: Math.round(b.x + b.w / 2), y: Math.round(b.y + b.h / 2) } : undefined);

/** Console entries that carry text a page chose; used by the injection scan and to keep results short. */
export const clipText = clip;
