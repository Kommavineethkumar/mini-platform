// Fixed top-bar actions (docs/design/app-kinds.md § 7.5, AK17): the `topbar` manifest block, and the pure model of the strip the
// shell draws from it. No imports, so the shell, the Builder's preview and the tests use the same code.
//
// Mirror of crates/mini-contract/src/topbar.rs (the same limits). The person's choices (hide, reorder, reset) are stored per app in
// the core setting `topbar.actions.<appId>` as a `StoredTopbar`, so a restart and a reinstall keep them.

export const TOPBAR_MAX_DECLARED = 12;
/** Most actions the strip shows at once; the rest are behind "More". */
export const TOPBAR_MAX_VISIBLE = 5;

/** One button of the strip. `action` is one of the declaring app's own actions; `input` is static. */
export interface TopbarAction {
  id: string;
  title: string;
  /** A kit icon name. */
  icon: string;
  action: string;
  input?: Record<string, unknown>;
  /** Text of the question asked before running. A `destructive` or `external` action always asks. */
  confirm?: string;
  /** `Mod+N`: modifiers Mod, Ctrl, Alt, Shift, Super, then one key. */
  shortcut?: string;
  /** Shown from the start (default true). `false`: exists, starts hidden. */
  default?: boolean;
}

export interface TopbarBlock {
  actions?: TopbarAction[];
  /** Proactive activities (AK18). */
  activities?: unknown[];
}

/** What the person changed for one app. Absent fields mean "as declared". */
export interface StoredTopbar {
  /** Action ids in the person's order. Ids not listed follow in manifest order. */
  order?: string[];
  /** `true` shows an action that starts hidden, `false` hides one that starts shown. */
  show?: Record<string, boolean>;
}

export interface StripModel {
  /** In the strip, in order (at most `max`). */
  visible: TopbarAction[];
  /** Shown but beyond the visible count: behind "More". */
  more: TopbarAction[];
  /** Hidden by the person, or hidden by default: only the customise list shows them. */
  hidden: TopbarAction[];
  /** Every declared action in the person's order (what the customise list shows). */
  all: TopbarAction[];
  /** The person changed something (a Reset is meaningful). */
  customized: boolean;
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** The core setting that holds `StoredTopbar` for an app. Long app ids are shortened with a hash so the key stays within the host's 100 characters. */
export function topbarSettingKey(appId: string): string {
  const key = `topbar.actions.${appId}`;
  if (key.length <= 100) return key;
  let h = 5381;
  for (let i = 0; i < appId.length; i++) h = ((h * 33) ^ appId.charCodeAt(i)) >>> 0;
  return `topbar.actions.${appId.slice(0, 70)}.${h.toString(36)}`;
}

/** A setting value read as untrusted: only known shapes survive. */
export function normalizeStored(v: unknown): StoredTopbar {
  const o: StoredTopbar = {};
  if (!isObj(v)) return o;
  if (Array.isArray(v.order)) {
    const seen = new Set<string>();
    const order = v.order.filter((x): x is string => typeof x === "string" && x.length <= 40 && !seen.has(x) && !!seen.add(x)).slice(0, TOPBAR_MAX_DECLARED);
    if (order.length) o.order = order;
  }
  if (isObj(v.show)) {
    const show: Record<string, boolean> = {};
    for (const [k, b] of Object.entries(v.show)) if (typeof b === "boolean" && k.length <= 40 && Object.keys(show).length < TOPBAR_MAX_DECLARED) show[k] = b;
    if (Object.keys(show).length) o.show = show;
  }
  return o;
}

/** The declared actions of a manifest (any manifest-shaped value), skipping entries that are not well formed. */
export function declaredActions(manifest: unknown): TopbarAction[] {
  const block = isObj(manifest) && isObj(manifest.topbar) ? manifest.topbar : undefined;
  const list = block && Array.isArray(block.actions) ? block.actions : [];
  return list
    .filter((a): a is Json => isObj(a) && typeof a.id === "string" && typeof a.title === "string" && typeof a.icon === "string" && typeof a.action === "string")
    .slice(0, TOPBAR_MAX_DECLARED) as unknown as TopbarAction[];
}

const isShown = (a: TopbarAction, s: StoredTopbar) => s.show?.[a.id] ?? a.default !== false;

/** The person's order: their list first (ids that still exist), then new or unlisted actions in manifest order. */
export function orderedActions(actions: TopbarAction[], stored: StoredTopbar): TopbarAction[] {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const first = (stored.order ?? []).flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  const rest = actions.filter((a) => !first.includes(a));
  return [...first, ...rest];
}

/**
 * What the strip shows for a manifest. **This is also the preview hook the Builder uses**: pass any manifest-shaped value and,
 * optionally, a `StoredTopbar` to see how the strip looks, what lands in "More" and what starts hidden.
 */
export function topbarStripModel(manifest: unknown, stored: unknown = undefined, max = TOPBAR_MAX_VISIBLE): StripModel {
  const s = normalizeStored(stored);
  const all = orderedActions(declaredActions(manifest), s);
  const shown = all.filter((a) => isShown(a, s));
  return {
    visible: shown.slice(0, max),
    more: shown.slice(max),
    hidden: all.filter((a) => !isShown(a, s)),
    all,
    customized: !!(s.order?.length || (s.show && Object.keys(s.show).length)),
  };
}

/** Drop entries that equal the declared defaults, so "as declared" stores nothing. */
function tidy(actions: TopbarAction[], s: StoredTopbar): StoredTopbar | null {
  const out: StoredTopbar = {};
  const declaredOrder = actions.map((a) => a.id);
  const order = (s.order ?? []).filter((id) => declaredOrder.includes(id));
  const full = orderedActions(actions, { order });
  if (full.some((a, i) => a.id !== declaredOrder[i])) out.order = full.map((a) => a.id);
  const show: Record<string, boolean> = {};
  for (const a of actions) {
    const v = s.show?.[a.id];
    if (v !== undefined && v !== (a.default !== false)) show[a.id] = v;
  }
  if (Object.keys(show).length) out.show = show;
  return out.order || out.show ? out : null;
}

/** Show or hide one action. Returns what to store (`null`: nothing, delete the setting). */
export function setActionShown(manifest: unknown, stored: unknown, id: string, shown: boolean): StoredTopbar | null {
  const actions = declaredActions(manifest);
  if (!actions.some((a) => a.id === id)) return tidy(actions, normalizeStored(stored));
  const s = normalizeStored(stored);
  return tidy(actions, { ...s, show: { ...(s.show ?? {}), [id]: shown } });
}

/** Move one action to position `to` (0 is first) in the person's order. */
export function moveAction(manifest: unknown, stored: unknown, id: string, to: number): StoredTopbar | null {
  const actions = declaredActions(manifest);
  const s = normalizeStored(stored);
  const cur = orderedActions(actions, s).map((a) => a.id);
  const from = cur.indexOf(id);
  if (from < 0) return tidy(actions, s);
  cur.splice(from, 1);
  cur.splice(Math.max(0, Math.min(cur.length, to)), 0, id);
  return tidy(actions, { ...s, order: cur });
}

/** Does the key press match a shortcut like `Mod+N`? `mac`: `Mod` is the Command key, otherwise Control. Letters compare ignoring case. */
export function shortcutMatches(shortcut: string, e: { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }, mac: boolean): boolean {
  const parts = shortcut.split("+");
  const key = parts.pop();
  if (!key || !parts.length) return false;
  const want = { meta: false, ctrl: false, alt: false, shift: false };
  for (const m of parts) {
    if (m === "Mod") want[mac ? "meta" : "ctrl"] = true;
    else if (m === "Ctrl") want.ctrl = true;
    else if (m === "Alt") want.alt = true;
    else if (m === "Shift") want.shift = true;
    else if (m === "Super") want.meta = true;
    else return false;
  }
  if (want.meta !== e.metaKey || want.ctrl !== e.ctrlKey || want.alt !== e.altKey || want.shift !== e.shiftKey) return false;
  return e.key.toLowerCase() === key.toLowerCase() || e.code === key || e.code === `Key${key.toUpperCase()}` || e.code === `Digit${key}`;
}
