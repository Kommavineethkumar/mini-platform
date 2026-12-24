// Per-app looks (docs/design/quick-style/DESIGN.md "Per-app looks"): one app can keep its own accent and Increase contrast while
// the rest of Mini, the shell's own chrome included, keeps the global look. Stored as the core setting `appearance.apps`
// (`{[appId]: {accent?, contrast?}}`), validated on read like `appearance.looks`, with a device copy for the first frames.
//
// The app frames hear the effective value (the app's override, else the global choice) through the additive `accent` and
// `contrast` messages (CONTRACT § 5): `startAppLookBridge` posts each frame what it should show, after `init` when it is not the
// default, and again whenever the global choice, the app's override or the theme changes. Native pages are not frames here
// (websites in the Browser never get either message), and an override never reaches another app.
//
// Theme stays global: a frame's theme also drives its `init`, the iframe's colour scheme and the shell-drawn pane chrome around
// it, so a per-app theme would split one pane in two looks. Text size, density and Reduce transparency are global too and
// ride the additive `appearance` message (and the `init` bundle), so every app built on the kit follows them.
//
// A theme pack (state/themePack.ts) rides the same bridge: every frame hears the pack's tokens in the additive `pack` message,
// and the pack's accent in `accent` where the effective accent is the system's.
import { effect, signal, type ReadonlySignal } from "@preact/signals";
import { getTextSize, onTextSize, textScaleOf, type TextSize } from "@mini/kit";
import { iconPack } from "./iconPacks";
import { accentFor, accentPref, choose, contrastPref, densityPref, isAccent, isContrast, onAppearanceSync, transparencyPref, type Accent, type Contrast, type Density, type IconPack, type Transparency } from "./appearance";
import { allFrames, onFrameReady, post, type FrameCtx } from "../frame/bridge";
import { effectiveLook as glassLook } from "./glass";
import { packAccent, packLook, packTokens, themePackPref, type ThemePack } from "./themePack";
import { drawnPack, packStrength } from "./packStrength";

export interface AppLook { accent?: Accent; contrast?: Contrast }
export type AppLooks = Record<string, AppLook>;
export const APP_LOOKS_KEY = "appearance.apps";
export const APP_LOOKS_LS = "mini.appLooks";
/** At most this many apps keep a look of their own. */
export const APP_LOOKS_MAX = 64;
/** The shell's own pages (state/layout.ts CORE): never an app with a look of its own. */
const CORE_ID = "core";

/** A manifest app id (CONTRACT § 1: reverse-DNS, `[a-z0-9.-]`, 3–100 characters), never the shell's own. */
export const isAppId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9.-]{3,100}$/.test(v) && v !== CORE_ID;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** An app's own entry (never something inherited, like `constructor`, which is a valid id shape). */
const ownLook = (looks: AppLooks, id: string): AppLook | undefined => (Object.hasOwn(looks, id) ? looks[id] : undefined);

/** One app's stored look: its valid fields only, or null when none is left. */
export function parseAppLook(v: unknown): AppLook | null {
  if (!isObj(v)) return null;
  const out: AppLook = {};
  if (isAccent(v.accent)) out.accent = v.accent;
  if (isContrast(v.contrast)) out.contrast = v.contrast;
  return out.accent || out.contrast ? out : null;
}

/** The map: valid app ids with a valid look, at most APP_LOOKS_MAX (the first ones kept); {} for anything else. */
export function parseAppLooks(v: unknown): AppLooks {
  const out: AppLooks = {};
  if (!isObj(v)) return out;
  let n = 0;
  for (const id of Object.keys(v)) {
    if (n >= APP_LOOKS_MAX) break;
    if (!isAppId(id)) continue;
    const l = parseAppLook(v[id]);
    if (l) { out[id] = l; n++; }
  }
  return out;
}

/** `appearance.apps` from the core settings, flat or nested; undefined when the key is absent (keep what this window has). */
export function appLooksFromSettings(s: unknown): AppLooks | undefined {
  if (!isObj(s)) return undefined;
  if (APP_LOOKS_KEY in s) return parseAppLooks(s[APP_LOOKS_KEY]);
  if (isObj(s.appearance) && "apps" in s.appearance) return parseAppLooks(s.appearance.apps);
  return undefined;
}

function readLocal(): AppLooks {
  try { return parseAppLooks(JSON.parse(localStorage.getItem(APP_LOOKS_LS) ?? "{}")); } catch { return {}; }
}
export const appLooks = signal<AppLooks>(readLocal());

/** What an app's frames show: its override, else the global choice. */
export function effectiveLook(appId: string, looks: AppLooks, accent: Accent, contrast: Contrast): { accent: Accent; contrast: Contrast } {
  const own = isAppId(appId) ? ownLook(looks, appId) : undefined;
  return { accent: own?.accent ?? accent, contrast: own?.contrast ?? contrast };
}

function save(next: AppLooks) {
  appLooks.value = next;
  choose(APP_LOOKS_KEY, APP_LOOKS_LS, next);
}

/**
 * Give one app its own accent and/or contrast; `null` for a field goes back to the global one (an app left with no field is
 * dropped). A new app over the cap first drops apps that are no longer installed (`installed`, when known); false when the
 * list is still full, the id is not an app's, or a value is off.
 */
export function setAppLook(appId: string, patch: { accent?: Accent | null; contrast?: Contrast | null }, installed?: readonly string[]): boolean {
  if (!isAppId(appId)) return false;
  if (patch.accent != null && !isAccent(patch.accent)) return false;
  if (patch.contrast != null && !isContrast(patch.contrast)) return false;
  let cur = { ...appLooks.peek() };
  const had = !!ownLook(cur, appId);
  const entry: AppLook = { ...ownLook(cur, appId) };
  if (patch.accent === null) delete entry.accent; else if (patch.accent) entry.accent = patch.accent;
  if (patch.contrast === null) delete entry.contrast; else if (patch.contrast) entry.contrast = patch.contrast;
  const keep = !!(entry.accent || entry.contrast);
  if (keep && !had && Object.keys(cur).length >= APP_LOOKS_MAX) {
    if (installed) cur = Object.fromEntries(Object.entries(cur).filter(([id]) => installed.includes(id)));
    if (Object.keys(cur).length >= APP_LOOKS_MAX) return false;
  }
  if (keep) cur[appId] = entry; else delete cur[appId];
  save(cur);
  return true;
}
/** "Reset this app". */
export function resetAppLook(appId: string): boolean {
  if (!ownLook(appLooks.peek(), appId)) return false;
  const next = { ...appLooks.peek() };
  delete next[appId];
  save(next);
  return true;
}
/** "Reset all" in Settings. */
export function resetAllAppLooks(): void {
  if (Object.keys(appLooks.peek()).length) save({});
}

// Another window or device: the core settings (start, `settings.changed`), unless a choice was just made here; and another
// window of this profile through localStorage.
onAppearanceSync((settings, fresh) => {
  const v = appLooksFromSettings(settings);
  if (!v || fresh(APP_LOOKS_KEY) || JSON.stringify(v) === JSON.stringify(appLooks.peek())) return;
  appLooks.value = v;
  try { localStorage.setItem(APP_LOOKS_LS, JSON.stringify(v)); } catch { /* private mode */ }
});
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key !== APP_LOOKS_LS) return;
    let v: unknown = {};
    try { v = JSON.parse(e.newValue ?? "{}"); } catch { /* not ours */ }
    appLooks.value = parseAppLooks(v);
  });
}

// ---------------------------------------------------------------- the bridge to app frames
/** What a fresh document assumes before the shell says anything: the kit's accent, and the system's contrast. */
const BASELINE = { accent: JSON.stringify({ accent: null }), contrast: JSON.stringify({ contrast: null }), pack: JSON.stringify({ tokens: null, layout: null, frame: null }) };

/**
 * The `accent`, `contrast` and `pack` messages for one app's frames. With a theme pack on, the frame also hears the pack's
 * tokens, `layout` (always null: the shell no longer sends one, and null clears the mark an older app wrote) and which frame is on (`frame`, null with no pack), and the pack's accent stands in
 * only where the effective accent is the system's (a chosen accent still wins).
 */
export function lookMessages(
  appId: string, theme: "light" | "dark", looks: AppLooks = appLooks.peek(), accent: Accent = accentPref.peek(),
  contrast: Contrast = contrastPref.peek(), pack: ThemePack | null = drawnPack(themePackPref.peek()), liquid: boolean = glassLook.peek() === "liquid",
) {
  const l = effectiveLook(appId, looks, accent, contrast);
  const more = l.contrast === "more";
  const own = accentFor(l.accent, theme);
  const eff = own.accent === null && pack ? (packAccent(pack, theme) ?? own) : own;
  const pk: { tokens: Record<string, string> | null; layout: null; frame: string | null; look?: { c: Record<string, string>; m: string[] } } =
    { tokens: pack ? packTokens(pack, theme, { liquid, contrastMore: more }) : null, layout: null, frame: pack ? pack.frame : null };
  // The look is compiled with the accent this app actually shows (never the shell page's --sys-accent), and only when it says something.
  if (pack && !more) {
    const w = packLook(pack, theme, eff.accent ?? undefined);
    if (w.m.length > 0 || Object.keys(w.c).length > 0) pk.look = { c: w.c, m: w.m };
  }
  return {
    accent: eff,
    contrast: { contrast: more ? ("more" as const) : null },
    pack: pk,
  };
}

/** Text size as chosen on this device (kit `textScale.ts`), followed for the `appearance` message. */
export const appTextSize = signal<TextSize>(getTextSize());
onTextSize((s) => { appTextSize.value = s; });

/**
 * The additive `appearance` message for every app frame (CONTRACT § 5): Text size as a multiplier (null at the design size),
 * Compact density and Reduce transparency (null for comfortable and for following the system; "full" is the person's Off), and the
 * icons bots are drawn with (null for Mini's own).
 */
export function appearanceMessage(
  size: TextSize = appTextSize.peek(), density: Density = densityPref.peek(), transparency: Transparency = transparencyPref.peek(), icons: IconPack = iconPack.peek(),
): { textScale: number | null; density: "compact" | null; transparency: "reduced" | "full" | null; iconPack: "classic" | null } {
  const scale = textScaleOf(size);
  return { textScale: scale === 1 ? null : scale, density: density === "compact" ? "compact" : null, transparency: transparency === "system" ? null : transparency, iconPack: icons === "classic" ? "classic" : null };
}
const APPEARANCE_BASELINE = JSON.stringify({ textScale: null, density: null, transparency: null, iconPack: null });

let started = false;
/**
 * Post each ready app frame its effective accent and contrast (store.ts starts it with the resolved theme). Per frame, a message
 * goes out only when its value differs from the last one that frame heard; a new document starts from the baseline, so it hears
 * only what is not the default, right after its `init`.
 */
export function startAppLookBridge(theme: ReadonlySignal<"light" | "dark">): void {
  if (started) return;
  started = true;
  const sent = new WeakMap<FrameCtx, { accent: string; contrast: string; pack: string; appearance: string }>();
  const sendTo = (ctx: FrameCtx, t: "light" | "dark") => {
    const m = lookMessages(ctx.appId, t);
    const look = appearanceMessage();
    const prev = sent.get(ctx) ?? { ...BASELINE, appearance: APPEARANCE_BASELINE };
    const a = JSON.stringify(m.accent), c = JSON.stringify(m.contrast), p = JSON.stringify(m.pack), ap = JSON.stringify(look);
    if (p !== prev.pack) post(ctx, { type: "pack", ...m.pack });
    if (a !== prev.accent) post(ctx, { type: "accent", ...m.accent });
    if (c !== prev.contrast) post(ctx, { type: "contrast", ...m.contrast });
    if (ap !== prev.appearance) post(ctx, { type: "appearance", ...look });
    sent.set(ctx, { accent: a, contrast: c, pack: p, appearance: ap });
  };
  effect(() => {
    // Subscribe to every input; the posts read them with peek.
    void accentPref.value; void contrastPref.value; void appLooks.value; void themePackPref.value; void packStrength.value; void glassLook.value;
    void appTextSize.value; void densityPref.value; void transparencyPref.value; void iconPack.value;
    const t = theme.value;
    for (const ctx of allFrames()) if (ctx.ready) sendTo(ctx, t);
  });
  const seedSent = (ctx: FrameCtx, t: "light" | "dark") => {
    const m = lookMessages(ctx.appId, t);
    const look = appearanceMessage();
    sent.set(ctx, {
      accent: JSON.stringify(m.accent),
      contrast: JSON.stringify(m.contrast),
      pack: JSON.stringify(m.pack),
      appearance: JSON.stringify(look),
    });
  };
  onFrameReady((ctx) => {
    sent.delete(ctx);
    if (ctx.bundledInit) seedSent(ctx, theme.peek());
    else sendTo(ctx, theme.peek());
  });
}
