// Glass where it is real (docs/design/mini-vision/settings.html#looks, PRODUCT.md decision 11): the Look picker says
// what this machine really draws, and never promises more. macOS 26 draws true glass (the native layer, glass.rs);
// older macOS draws the frosted sidebar (the window's vibrancy); Windows 11 draws Mica when the window has it; anything
// else gets a tinted solid. Reduce transparency (the system's or Mini's own) and battery saver turn every case into a
// tinted solid, and the label says why.
//
// What the shell knows: `window.__MINI__.platform` and `.vibrant` (scripts.rs: a see-through window, macOS vibrancy or
// a Windows backdrop that took), whether the native layer can draw glass (glass.ts `glassSupported`, the desktop's
// answer), Reduce transparency (glass.ts `transparencyReduced`), the Windows version where the web view tells it
// (`navigator.userAgentData`, Chromium: platform version 13 and up is Windows 11), and the battery where the web view
// tells it (`navigator.getBattery`, Chromium; not on a Mac). Battery saver is read as running on battery at 20% or less,
// which is when Windows turns its own battery saver on by default. On a Mac the desktop says when Low Power Mode is on
// (the glass state, glassBridge.ts): the window is solid then, and that counts as battery saver too.
import { computed, signal } from "@preact/signals";
import { batterySaver, glassSupported, reduceTransparency, transparencyReduced } from "./glass";

export type GlassMaterial = "true" | "frosted" | "mica" | "tinted";
export type GlassPlatform = "macos" | "windows" | "linux" | "browser";

export interface GlassMachine {
  platform: GlassPlatform;
  /** The native layer can draw macOS 26 glass. */
  nativeGlass: boolean;
  /** The window is see-through (macOS vibrancy, or a Windows Mica or Acrylic backdrop that took). */
  vibrant: boolean;
  /** 11 or 10 when known; null when the web view does not say. */
  windows: 11 | 10 | null;
  /** The system's Reduce transparency. */
  systemReduce: boolean;
  /** Mini's own Reduce transparency (Settings › Appearance). */
  miniReduce: boolean;
  batterySaver: boolean;
  /** macOS Low Power Mode, as the desktop reports it. */
  lowPower: boolean;
}

export interface GlassOnMachine {
  /** What Glass is drawn as here. */
  material: GlassMaterial;
  /** One plain sentence: what this machine gets. */
  label: string;
  /** Why it is a tinted solid when this machine could draw more, or null. */
  reason: "reduce-system" | "reduce-mini" | "low-power" | "battery" | null;
}

const machineName = (p: GlassPlatform) => (p === "macos" ? "this Mac" : p === "windows" ? "this PC" : p === "linux" ? "Linux" : "a browser");

/** What Glass renders as on a machine, and the sentence that says so. Pure. */
export function glassOnMachine(m: GlassMachine): GlassOnMachine {
  const could = couldDraw(m);
  if (could !== "tinted") {
    const name = machineName(m.platform);
    if (m.systemReduce) return { material: "tinted", label: `Reduce transparency is on in your system settings, so ${name} gets a tinted solid.`, reason: "reduce-system" };
    if (m.miniReduce) return { material: "tinted", label: `Reduce transparency is on in Mini, so ${name} gets a tinted solid.`, reason: "reduce-mini" };
    if (m.lowPower) return { material: "tinted", label: `Low Power Mode is on, so ${name} gets a tinted solid until you turn it off.`, reason: "low-power" };
    if (m.batterySaver) return { material: "tinted", label: "Your battery is low, so glass is a tinted solid until you plug in.", reason: "battery" };
  }
  if (m.platform === "windows" && could === "tinted") {
    const label = m.windows === 10 ? "Windows 10 gets a tinted solid." : m.windows === 11 ? "This PC gets a tinted solid. Mini draws Mica here when its Mica backdrop is turned on." : "This PC gets a tinted solid.";
    return { material: could, label, reason: null };
  }
  return { material: could, label: LABELS[m.platform][could] ?? "This machine gets a tinted solid.", reason: null };
}

function couldDraw(m: GlassMachine): GlassMaterial {
  if (m.platform === "macos") return m.nativeGlass ? "true" : m.vibrant ? "frosted" : "tinted";
  if (m.platform === "windows" && m.vibrant) return m.windows === 10 ? "frosted" : "mica";
  return "tinted";
}

const LABELS: Record<GlassPlatform, Partial<Record<GlassMaterial, string>>> = {
  macos: {
    true: "On this Mac you get true glass.",
    frosted: "This Mac gets the frosted sidebar. True glass needs macOS 26.",
    tinted: "This Mac gets a tinted solid.",
  },
  windows: {
    mica: "This PC gets Mica: the window takes its colour from your wallpaper.",
    frosted: "This PC gets a frosted backdrop. Windows 11 draws Mica.",
  },
  linux: { tinted: "On Linux, Mini draws a tinted solid instead of glass." },
  browser: { tinted: "In a browser Mini draws a tinted solid. The desktop app draws real glass where the system can." },
};

// ───────────────────────────── live ─────────────────────────────

type MiniGlobal = { desktop?: boolean; platform?: string; vibrant?: boolean };
const mini = (): MiniGlobal | undefined => (typeof window === "undefined" ? undefined : (window as Window & { __MINI__?: MiniGlobal }).__MINI__);

/** The platform as the desktop names it; anything else (a browser, no desktop) is "browser". */
export function platformOf(g: MiniGlobal | undefined): GlassPlatform {
  if (!g?.desktop) return "browser";
  return g.platform === "macos" || g.platform === "windows" || g.platform === "linux" ? g.platform : "browser";
}

/** Chromium's `platformVersion` on Windows: 13 and up is Windows 11, 1 to 10 is Windows 10. */
export function windowsFromPlatformVersion(v: unknown): 11 | 10 | null {
  if (typeof v !== "string") return null;
  const major = Number(v.split(".")[0]);
  if (!Number.isInteger(major) || major < 1) return null;
  return major >= 13 ? 11 : 10;
}

/** Battery saver as read from the Battery Status API: on battery at 20% or less. */
export function saverFromBattery(b: { charging?: unknown; level?: unknown } | null | undefined): boolean {
  return !!b && b.charging === false && typeof b.level === "number" && b.level <= 0.2;
}

const windowsVersion = signal<11 | 10 | null>(null);
/** macOS Low Power Mode, as the desktop last reported it. */
export const lowPowerMode = signal(false);
/** The battery as the web view last read it: on battery at 20% or less. */
let batteryLow = false;
/** Battery saver is either source saying so: the desktop's Low Power Mode, or the web view's battery reading. */
const publishSaver = () => { batterySaver.value = lowPowerMode.peek() || batteryLow; };

/** The desktop said whether Low Power Mode is on (glassBridge.ts, with the glass state). */
export function setLowPowerMode(on: boolean): void {
  lowPowerMode.value = on;
  publishSaver();
}
/** `window.__MINI__` as it was when this module loaded (it is frozen, set before the shell's scripts run). */
const host = signal<MiniGlobal | undefined>(mini());

/** What Glass is on this machine, live. */
export const glassHere = computed<GlassOnMachine>(() => {
  const g = host.value;
  return glassOnMachine({
    platform: platformOf(g), nativeGlass: glassSupported.value, vibrant: g?.vibrant === true, windows: windowsVersion.value,
    systemReduce: reduceTransparency.value, miniReduce: transparencyReduced.value && !reduceTransparency.value, batterySaver: batterySaver.value, lowPower: lowPowerMode.value,
  });
});

let probed = false;
/** Ask the web view for the Windows version and the battery, where it can tell. Idempotent; cheap. */
export function probeGlassMachine(): void {
  if (probed || typeof navigator === "undefined") return;
  probed = true;
  const nav = navigator as Navigator & {
    userAgentData?: { platform?: string; getHighEntropyValues?(hints: string[]): Promise<{ platformVersion?: string }> };
    getBattery?(): Promise<{ charging: boolean; level: number; addEventListener(t: string, f: () => void): void }>;
  };
  if (platformOf(host.peek()) === "windows" && nav.userAgentData?.getHighEntropyValues) {
    nav.userAgentData.getHighEntropyValues(["platformVersion"]).then((v) => { windowsVersion.value = windowsFromPlatformVersion(v.platformVersion); }, () => {});
  }
  if (typeof nav.getBattery === "function") {
    nav.getBattery().then((b) => {
      const read = () => { batteryLow = saverFromBattery(b); publishSaver(); };
      read();
      b.addEventListener("chargingchange", read);
      b.addEventListener("levelchange", read);
    }, () => {});
  }
}

/** Test hook. */
export function resetGlassMachineForTest(): void { probed = false; host.value = mini(); windowsVersion.value = null; lowPowerMode.value = false; batteryLow = false; batterySaver.value = false; }
