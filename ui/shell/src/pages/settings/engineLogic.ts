// Browser engine choices: names, sizes, states and copy (pure, unit tested). CONTRACT § 3.6.
// Used by Settings › Browser engine and by the "How should Mini browse?" step of first run.
import type { EngineFeatures } from "@mini/types";
import type { UpdateOffer } from "../../state/updatesModel";
import type { EngineInfo, EngineProgress, SwitchResult } from "../../api/client";
import { bytes } from "../common/format";

export type Platform = "mac" | "linux" | "windows" | "other";

export function platformOf(ua: string): Platform {
  const s = ua.toLowerCase();
  if (/android|iphone|ipad/.test(s)) return "other";
  if (/mac/.test(s)) return "mac";
  if (/win/.test(s)) return "windows";
  if (/linux|x11|cros/.test(s)) return "linux";
  return "other";
}

export const SYSTEM = "system";
const nameOfBuiltIn: Record<Platform, string> = {
  mac: "WebKit (Safari's engine)",
  linux: "WebKit (GTK)",
  windows: "WebView2 (Microsoft Edge's engine)",
  other: "your system's web engine",
};

const generic = (label: string) => !label.trim() || /^(system|built-?in|default)$/i.test(label.trim());

/** "Built-in · WebKit (Safari's engine)" on a Mac, "Built-in · WebView2 …" on Windows. */
export function engineTitle(e: EngineInfo, platform: Platform): string {
  if (e.builtIn) {
    if (/^built-?in/i.test(e.label)) return e.label;
    // The host may already say so ("WebKit (built in)"): "Built-in · WebKit", not "built in" twice.
    const label = e.label.replace(/\s*\(built[- ]?in\)\s*$/i, "");
    return `Built-in · ${generic(label) ? nameOfBuiltIn[platform] : label}`;
  }
  if (e.family === "chromium") return "Chromium · developer preview";
  if (e.family === "webkit") return /webkit/i.test(e.label) ? e.label : "WebKit";
  return e.label;
}

/** The short name used in "Switch to …" and in toasts. */
export function shortName(e: Pick<EngineInfo, "builtIn" | "family" | "label">): string {
  if (e.builtIn) return "Built-in";
  if (e.family === "chromium") return "Chromium";
  if (e.family === "webkit") return "WebKit";
  return e.label || "this engine";
}

/** How the engine puts pixels on screen. The host may say; otherwise the built-in engine is native and a pack is streamed. */
export const kindOf = (e: Pick<EngineInfo, "builtIn" | "kind">): "native" | "offscreen" => e.kind ?? (e.builtIn ? "native" : "offscreen");

export function sizeText(e: EngineInfo): string {
  if (e.builtIn) return "0 MB";
  if (e.downloadBytes) return bytes(e.downloadBytes);
  return e.family === "chromium" ? "about 200 MB" : "Size not known yet"; // an engine not installed yet has not said its size
}

export function ramNote(e: EngineInfo): string {
  if (e.builtIn) return "Lightest: uses what your system already has.";
  if (e.family === "chromium") return "Uses more memory: about 400 MB for one tab.";
  return "About the same memory as Built-in.";
}

/** "2 tabs use it now. A new default applies to new tabs." Nothing with no tab running: a count of none helps nobody. */
export function runningTabsText(e: Pick<EngineInfo, "running">): string | undefined {
  const n = (e.running ?? []).reduce((sum, r) => sum + r.pages, 0);
  return n > 0 ? `${n} ${n === 1 ? "tab uses" : "tabs use"} it now. A new default applies to new tabs.` : undefined;
}

export function sellingPoint(e: EngineInfo): string {
  if (e.builtIn) return "The simple option. Nothing to download.";
  if (e.family === "chromium") {
    // Before the pack is installed its features are not known: say what the engine is for. Once the host lists them, name only what it supports.
    if (!e.features || Object.keys(e.features).length === 0) return "For developers: DevTools and Chromium compatibility.";
    const has = [e.features.extensions ? "Chrome extensions" : "", e.features.devtools ? "DevTools" : ""].filter(Boolean);
    return has.length ? `For developers: ${has.join(", ")}.` : "For developers and testing.";
  }
  return "Safari's engine, as a download.";
}

/** Chromium is a testing build for developers (D22: offered to everyone). Shown on its cards in onboarding and Settings; other engines have no note. */
export const PREVIEW_NOTE = "Intended for developers. A testing build (Chrome for Testing); updates come through Mini.";
export const previewNote = (e: Pick<EngineInfo, "builtIn" | "family">): string | undefined => (!e.builtIn && e.family === "chromium" ? PREVIEW_NOTE : undefined);

/** Whose software the Chromium download is and where its notices are (docs/LICENSING.md, "Chrome for Testing"). Shown where the download is offered, until it is on this computer. */
export const GOOGLE_NOTICE = "This downloads Chrome for Testing from Google. It is Google software under Google's terms; its open-source notices open at chrome://credits in this engine.";
export const googleNotice = (e: Pick<EngineInfo, "builtIn" | "family" | "downloaded">): string | undefined => (!e.builtIn && e.family === "chromium" && !e.downloaded ? GOOGLE_NOTICE : undefined);

/**
 * Why an engine that is installed and downloaded still cannot be used: the host's sentence for its last failed start. Only for
 * engines a person can pick (not Built-in, not one that is unavailable for another stated reason).
 */
export function startProblem(e: Pick<EngineInfo, "builtIn" | "available" | "downloaded" | "startError">): string | undefined {
  if (e.builtIn || !e.available || !e.downloaded) return undefined;
  const m = e.startError?.message;
  return typeof m === "string" && m.trim() ? m.trim() : undefined;
}

/**
 * How far an engine pack is behind upstream Chrome, as the host reports it on the engine row (ER1, ENG-08): a warning past 21 days,
 * a refusal to start past 42. Only the host's own words and count are used: no age is worked out here. Undefined when the host
 * reports nothing to say (Built-in, a pack without `minUpstream`, a build that is recent enough).
 */
export interface Staleness { level: "warn" | "refused"; days?: number; text: string; /** The last day the host starts it, `YYYY-MM-DD`. */ until?: string }

export function stalenessOf(e: Pick<EngineInfo, "builtIn" | "stale" | "staleDays" | "warning" | "reason" | "startsUntil">): Staleness | undefined {
  if (e.builtIn) return undefined;
  const days = typeof e.staleDays === "number" && Number.isFinite(e.staleDays) && e.staleDays >= 0 ? Math.floor(e.staleDays) : undefined;
  const words = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  if (e.stale === "warn") {
    const text = words(e.warning);
    return text ? { level: "warn", days, text, until: words(e.startsUntil) } : undefined;
  }
  if (e.stale === "refused") {
    const text = words(e.reason) ?? words(e.warning);
    return text ? { level: "refused", days, text } : undefined;
  }
  return undefined;
}

/** The chip on the engine row: "23 days behind", "Refused · 44 days behind" (no number when the host gave none). */
export function stalePill(s: Staleness): string {
  const age = s.days !== undefined ? `${s.days} ${s.days === 1 ? "day" : "days"} behind` : undefined;
  if (s.level === "refused") return age ? `Refused · ${age}` : "Refused: too old";
  return age ?? "Update soon";
}

/** The engine-pack age past which the host will not start a pack (ER1, CONTRACT § 3.6); the host's sentence carries the pack's own count. */
export const REFUSE_AFTER_DAYS = 42;

/** How long a pack that is behind goes on: the day itself when the host names it. */
function stillStarts(s: Staleness, name: string): string {
  const [y, m, d] = (s.until ?? "").split("-").map(Number);
  if (!y || !m || !d) return `${name} still starts for now; Mini stops starting an engine more than ${REFUSE_AFTER_DAYS} days behind.`;
  const day = new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "long" });
  return `Mini starts this version of ${name} until ${day}, and not after that.`;
}

/**
 * The plain line under the host's sentence: what the person can do about it. `how` says which action sits beside it on the page
 * (an update on offer, or a check for one); with neither, the only way left is Library › Updates.
 */
export type StaleHow = "update" | "check";
export function staleAdvice(s: Staleness, name: string, inUse: boolean, how?: StaleHow): string {
  if (how === "update") {
    if (s.level === "refused") return inUse ? `Make Built-in the default, or update ${name} now.` : `Update ${name} now to use it again.`;
    return `${stillStarts(s, name)} Update it now.`;
  }
  if (how === "check") {
    if (s.level === "refused") return inUse ? `Make Built-in the default, or check for an update to ${name}.` : `Check for an update to ${name} to use it again.`;
    return `${stillStarts(s, name)} Check for updates.`;
  }
  if (s.level === "refused") return inUse ? `Make Built-in the default, or look for an update to ${name} in Library › Updates.` : `Look for an update to ${name} in Library › Updates to use it again.`;
  return `${stillStarts(s, name)} Look for an update in Library › Updates.`;
}

// ---------------------------------------------------------------- updating a pack from its row

/** The update the host has on offer for an installed engine pack (Built-in comes with Mini and has none). */
export function engineOffer(e: Pick<EngineInfo, "id" | "builtIn" | "installed">, offers: Record<string, UpdateOffer>): UpdateOffer | undefined {
  return e.builtIn || !e.installed ? undefined : offers[e.id];
}

/**
 * What the row can do about an update: `available` (a button), `working` (an update runs), `locked` (the organisation turned updates
 * off: a sentence, no button), `off` (the person turned them off: nothing), `none` (nothing on offer: a stale row may offer a check).
 */
export type EngineUpdateState = "none" | "available" | "working" | "locked" | "off";
export function engineUpdateState(offer: UpdateOffer | undefined, working: boolean): EngineUpdateState {
  if (working) return "working";
  if (!offer) return "none";
  if (offer.policy !== "off") return "available";
  return offer.locked ? "locked" : "off";
}

export interface FeatureRow { label: string; value: string; on: boolean }
export function featureRows(e: EngineInfo): FeatureRow[] {
  const f: EngineFeatures = e.features ?? {};
  const cap = (x: string) => `${x[0]!.toUpperCase()}${x.slice(1)}`;
  const ext = typeof f.extensions === "string" && f.extensions ? `${cap(f.extensions)} extensions` : f.extensions ? "yes" : "no";
  // An installed pack may not have been probed yet. No row promises that another engine will play protected video.
  const keys = f.drmProbed !== false && Array.isArray(f.drm) ? f.drm : undefined;
  const drm = f.drmProbed === false ? "not checked yet" : keys?.length ? keys.join(", ") : keys ? "no" : "not known";
  return [
    { label: "Extensions", value: ext, on: !!f.extensions },
    { label: "DevTools", value: f.devtools ? "yes" : "no", on: !!f.devtools },
    { label: "DRM video", value: drm, on: !!keys?.length },
  ];
}

export function featureSummary(e: EngineInfo): string[] {
  return featureRows(e).filter((r) => r.on).map((r) => (r.label === "Extensions" ? r.value : r.label === "DRM video" ? `DRM (${r.value})` : r.label));
}

// ---------------------------------------------------------------- state

export type EngineStatus = "current" | "ready" | "downloading" | "error" | "not-downloaded" | "not-installed" | "unavailable";

const ACTIVE: EngineProgress["phase"][] = ["downloading", "verifying", "unpacking", "warming"];
export const isActive = (p?: EngineProgress) => !!p && ACTIVE.includes(p.phase);

/** Which engine new pages open in. The host's `current` flag wins, then the `browser.engine` setting, then Built-in. */
export function currentEngineId(list: EngineInfo[], setting?: unknown): string {
  const flagged = list.find((e) => e.current);
  if (flagged) return flagged.id;
  if (typeof setting === "string" && list.some((e) => e.id === setting)) return setting;
  return list.find((e) => e.builtIn)?.id ?? SYSTEM;
}

export function engineStatus(e: EngineInfo, current: string, progress?: EngineProgress): EngineStatus {
  if (!e.available) return "unavailable";
  if (isActive(progress)) return "downloading";
  if (e.id === current) return "current";
  if (e.builtIn) return "ready";
  if (progress?.phase === "error") return "error";
  if (e.downloaded) return "ready";
  return e.installed ? "not-downloaded" : "not-installed";
}

export type ProgressMap = Record<string, EngineProgress>;
/** Fold an `engine.progress` event into the map. `ready` clears the entry (the list then says `downloaded`). */
export function applyProgress(map: ProgressMap, ev: EngineProgress): ProgressMap {
  if (!ev || typeof ev.id !== "string") return map;
  if (ev.phase === "ready" || ev.phase === "cancelled") { const { [ev.id]: _gone, ...rest } = map; return rest; }
  return { ...map, [ev.id]: ev };
}

/** 0..1, or undefined when the total is not known. */
export function progressFraction(p?: EngineProgress): number | undefined {
  if (!p || !p.total || p.total <= 0) return undefined;
  return Math.max(0, Math.min(1, (p.received ?? 0) / p.total));
}

export function progressText(p?: EngineProgress): string {
  if (!p) return "";
  if (p.phase === "warming") return "Warming";
  if (p.phase === "cancelled") return "Download cancelled";
  if (p.phase === "verifying") return "Checking the download";
  if (p.phase === "unpacking") return "Unpacking";
  if (p.phase === "error") return p.error ? `Download stopped: ${p.error}` : "Download stopped";
  const f = progressFraction(p);
  if (f === undefined) return p.received ? `Downloading ${bytes(p.received)}` : "Downloading";
  return `Downloading ${bytes(p.received ?? 0)} of ${bytes(p.total)} · ${Math.round(f * 100)}%`;
}

// ---------------------------------------------------------------- first run cards

export interface EngineCard {
  engine: EngineInfo;
  title: string;
  sub: string;
  size: string;
  ram: string;
  tag?: string;
  /** Greyed out, with `reason`. */
  disabled: boolean;
  reason?: string;
  /** Picking it starts a download that finishes in the background. */
  downloads: boolean;
  recommended: boolean;
  /** One plain line under the description, for engines that are a preview. */
  note?: string;
}

/**
 * Cards for "How should Mini browse?": Built-in first (recommended), then WebKit only when this platform offers it,
 * then Chromium. An unavailable Chromium is shown greyed out with the host's reason; an unavailable WebKit pack is left out.
 */
export function onboardingCards(list: EngineInfo[], platform: Platform): EngineCard[] {
  const card = (e: EngineInfo, i: number): EngineCard => {
    const disabled = !e.available;
    return {
      engine: e,
      title: engineTitle(e, platform),
      sub: sellingPoint(e),
      size: sizeText(e),
      ram: ramNote(e),
      tag: e.builtIn ? "Recommended" : undefined,
      disabled,
      reason: disabled ? e.reason || "Not available on this computer." : undefined,
      downloads: !e.builtIn && !e.downloaded,
      recommended: i === 0 && e.builtIn,
      note: previewNote(e),
    };
  };
  const builtIn = list.filter((e) => e.builtIn);
  const webkit = list.filter((e) => !e.builtIn && e.family === "webkit" && e.available);
  const chromium = list.filter((e) => !e.builtIn && e.family === "chromium");
  return [...builtIn, ...webkit, ...chromium].map(card);
}

// ---------------------------------------------------------------- switching

export const CARRIES_OVER = ["Open tabs", "History", "Bookmarks", "Saved passwords", "Cookies"] as const;
export const MAY_NOT_CARRY = ["Site storage: what sites keep on this computer (local storage, IndexedDB, offline data)"] as const;

/** The id the host gives the CEF way of browsing (`CEF_ENGINE_ID` in crates/mini-host/src/engines/mod.rs). */
export const CEF_ENGINE = "cef";
/** True for a change to or from the CEF way: the only changes where the host has something to say about sign-ins. */
export const involvesCef = (from: { id?: string } | undefined, to: { id?: string }): boolean => from?.id !== to.id && (from?.id === CEF_ENGINE || to.id === CEF_ENGINE);
/** Always true, so it cannot go stale: a change only affects new tabs. */
export const OPEN_TABS_LINE = "Tabs that are already open keep browsing the way they do now.";

/** The parts of an engine the result line reads; `id` lets it tell the CEF way. */
export type EngineRef = Pick<EngineInfo, "builtIn" | "family" | "label"> & { id?: string };

export interface SwitchCopy {
  title: string; lead: string; carries: readonly string[]; mayNot: readonly string[]; confirm: string; keep: string;
  /** The name of the dialog for a screen reader. */
  label: string;
  /** The sign-out sentence for a change between the other engines. Absent for the CEF way: the host says what happens to sign-ins in its answer. */
  warning?: string;
  /** Lines that are always true for this change. */
  notes: readonly string[];
}

/**
 * What the confirm step says. A change to or from the CEF way writes no sentence about cookies or sign-ins here (the host does not
 * carry them yet, and will one day): `switchResultLine` and `switchWarnings` show what the host answers, so no copy goes stale. That
 * change also does not name the way (the name is the owner's decision D7).
 */
export function switchCopy(from: EngineInfo | undefined, to: EngineInfo): SwitchCopy {
  const name = shortName(to);
  if (involvesCef(from, to)) {
    return {
      title: "Change how Mini browses?",
      label: "Change how Mini browses",
      lead: "New tabs will browse the new way.",
      // Not "Open tabs" (the note below says they stay as they are) and not "Cookies" (the host says what happens to sign-ins).
      carries: CARRIES_OVER.filter((t) => t !== "Cookies" && t !== "Open tabs"),
      mayNot: MAY_NOT_CARRY,
      notes: [OPEN_TABS_LINE],
      confirm: "Change how Mini browses",
      keep: "Keep as it is",
    };
  }
  return {
    title: `Switch to ${name}?`,
    label: "Switch engine",
    lead: `New tabs will use ${name}. Running tabs${from ? ` in ${shortName(from)}` : ""} keep their current engine.`,
    carries: CARRIES_OVER,
    mayNot: MAY_NOT_CARRY,
    warning: "Some sites may sign you out. Cookies are carried across, but site storage is not, so a few sites will ask you to sign in again.",
    notes: [],
    confirm: `Switch to ${name}`,
    keep: "Cancel",
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The host's names for the site storage a switch leaves behind (`notMoved`), in plain words. */
const STORAGE_WORDS: Record<string, string> = { localStorage: "local storage", indexedDB: "IndexedDB", serviceWorkers: "service workers", cache: "cache" };
const count = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined);
const listWords = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * ENG-03: the one line after a switch, naming what moved and what was skipped, from the host's own counts (`cookies.moved`,
 * `cookies.skipped`, `notMoved`). Shown also when nothing moved. Nothing is worked out: a count the host did not send is said to be
 * missing, never guessed. `migrate` false (no cookies were asked for) says so instead of "no cookies moved".
 * "Switched to Chromium. Moved 412 cookies; 9 skipped. Not moved: local storage, IndexedDB, service workers and cache."
 */
export function switchResultLine(r: SwitchResult | undefined, to?: EngineRef, migrate = true, from?: { id?: string }): string {
  // A change to or from the CEF way does not name it (decision D7), and "Chromium" would be wrong for it.
  const head = to && involvesCef(from, to) ? "Switched." : `${to ? `Switched to ${shortName(to)}` : "Engine switched"}.`;
  const moved = count(r?.cookies?.moved);
  const skipped = count(r?.cookies?.skipped);
  let cookies: string;
  if (!migrate) cookies = "Cookies were not carried over.";
  else if (moved === undefined) cookies = skipped === undefined ? "Mini did not say how many cookies moved or were skipped." : `Mini did not say how many cookies moved; ${skipped} skipped.`;
  else {
    const m = moved > 0 ? `Moved ${plural(moved, "cookie")}` : "No cookies moved";
    cookies = skipped === undefined ? `${m}; Mini did not say how many were skipped.` : `${m}; ${skipped > 0 ? `${skipped} skipped` : "none skipped"}.`;
  }
  const notMoved: unknown = r?.notMoved;
  const left = Array.isArray(notMoved) ? notMoved.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => STORAGE_WORDS[x] ?? x) : [];
  const storage = left.length ? ` Not moved: ${listWords(left)}.` : "";
  return `${head} ${cookies}${storage}`;
}

/** Warnings the host adds to a switch: trimmed, and each said once. */
export function switchWarnings(r?: SwitchResult): string[] {
  const w: unknown = r?.warnings;
  const list = Array.isArray(w) ? w : [];
  return [...new Set(list.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()))];
}

/** The persistent note after a switch: the result line, then each host warning once. With no warnings it is the result line alone. */
export const switchOutcome = (r: SwitchResult | undefined, to?: EngineRef, migrate = true, from?: { id?: string }): string =>
  [switchResultLine(r, to, migrate, from), ...switchWarnings(r)].join(" ");

/** The toast after a switch. A change to or from the CEF way does not name an engine (decision D7). */
export const switchToast = (from: { id?: string } | undefined, to: EngineInfo): string =>
  involvesCef(from, to) ? `Mini now browses the new way. ${OPEN_TABS_LINE}` : `Default engine is now ${shortName(to)}. Open tabs keep their engine.`;

// ---------------------------------------------------------------- remember "switch me when the download finishes"

export interface PendingSwitch { id: string; at: number }
export const PENDING_KEY = "mini.engine.switchWhenReady";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function loadPending(store: Store | undefined, now = Date.now()): PendingSwitch | undefined {
  try {
    const raw = store?.getItem(PENDING_KEY);
    if (!raw) return undefined;
    const v = JSON.parse(raw) as PendingSwitch;
    if (typeof v.id !== "string" || typeof v.at !== "number" || now - v.at > 24 * 3600_000) { store?.removeItem(PENDING_KEY); return undefined; }
    return v;
  } catch { return undefined; }
}
export const savePending = (store: Store | undefined, p: PendingSwitch | undefined) => {
  try { if (p) store?.setItem(PENDING_KEY, JSON.stringify(p)); else store?.removeItem(PENDING_KEY); } catch { /* storage is off */ }
};

/** Browser app setting the second Settings option writes (manifest key). */
export const ASK_KEY = "askBeforeEngineSwitch";
export const BROWSER_APP = "dev.mini.browser";

// ---------------------------------------------------------------- first run: what picking a card does

export type PickPlan = "stay" | "switch" | "install" | "download";
/** Built-in or an engine already on disk needs no download; a pack that is not installed yet is installed first. */
export function pickPlan(e: EngineInfo, current: string): PickPlan {
  if (e.id === current) return "stay";
  if (e.builtIn || e.downloaded) return "switch";
  return e.installed ? "download" : "install";
}

export const pickLabel = (e: EngineInfo | undefined, current: string): string => {
  if (!e) return "Continue";
  switch (pickPlan(e, current)) {
    case "download": case "install": return `Download ${shortName(e)} and continue`;
    case "switch": return `Use ${shortName(e)} and continue`;
    default: return "Continue";
  }
};
