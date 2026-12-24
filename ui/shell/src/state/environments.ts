import { computed, effect, signal, type ReadonlySignal, type Signal } from "@preact/signals";
import { api, type EnvironmentView, type LinkState } from "../api/client";
import { mini, type MiniEnvironment } from "./mini";
import { isDesktop, postDesktop } from "./popWindows";
import { THIS_DEVICE } from "./thisDevice";
import { visibleInterval } from "./visibleInterval";

const LOCAL: MiniEnvironment = { id: "local", name: THIS_DEVICE, kind: "local" };
/** Poll period while a remote exists or the menu is open, and while the current environment is not connected. */
const POLL_MS = 5000;
const POLL_FAST_MS = 2000;

export type SwitchResult = { ok: true } | { ok: false; code: string; message: string };

/** The host's list: `local` first, then each paired remote. */
export const environments: Signal<EnvironmentView[]> = signal([]);
/** The environment this window shows (what the desktop injected), `local` when it injected none. */
export const current: ReadonlySignal<MiniEnvironment> = computed(() => mini()?.environment ?? LOCAL);
/** The current environment's link: `connected` for local, `connecting` until a remote shows up in the list. */
export const currentLink: ReadonlySignal<LinkState> = computed(() => {
  const now = current.value;
  if (now.kind === "local") return { state: "connected" };
  return environments.value.find((e) => e.id === now.id)?.link ?? { state: "connecting" };
});
/** The host's entry for the environment this window shows, once the list has it (never for `local`). */
export const currentView: ReadonlySignal<EnvironmentView | undefined> = computed(() => {
  const now = current.value;
  return now.kind === "local" ? undefined : environments.value.find((e) => e.id === now.id);
});
/** Environments exist only on the desktop; a browser over Relay has none to manage. */
export const environmentsAvailable: ReadonlySignal<boolean> = computed(() => isDesktop());

const menuOpen = signal(false);
/** The menu tells us when it is open: while it is, the list is kept fresh. */
export function setEnvironmentMenuOpen(open: boolean): void {
  menuOpen.value = open;
}

let inflight: Promise<void> | undefined;
/** Reload the list. A failure keeps the last list. Overlapping calls share one request. */
export function refreshEnvironments(): Promise<void> {
  inflight ??= api.environments()
    .then((r) => { environments.value = r.environments; })
    .catch(() => { /* keep the last list */ })
    .finally(() => { inflight = undefined; });
  return inflight;
}

const pollMs = computed<number | null>(() => {
  if (!environmentsAvailable.value) return null;
  if (current.value.kind === "remote" && currentLink.value.state !== "connected") return POLL_FAST_MS;
  const hasRemote = current.value.kind === "remote" || environments.value.some((e) => e.kind === "remote");
  return hasRemote || menuOpen.value ? POLL_MS : null;
});

let polling = false;
/**
 * Start the poll loop (once). It follows `pollMs`: it stops when nothing needs fresh data and never runs off the desktop.
 * It also stops while the window is hidden, and refreshes at once on return if a period has passed.
 */
function startPolling(): void {
  if (polling || typeof window === "undefined") return;
  polling = true;
  effect(() => {
    const ms = pollMs.value;
    if (ms === null) return;
    void refreshEnvironments();
    return visibleInterval(() => void refreshEnvironments(), ms);
  });
}
startPolling();

let pending: ((r: SwitchResult) => void) | undefined;

/**
 * Ask the desktop to show another environment. At most one switch is pending: starting a newer one settles the older
 * as `superseded` at once (the desktop sends no reply for it). On success the page is usually replaced, so the promise
 * may never settle.
 */
export function switchEnvironment(id: string): Promise<SwitchResult> {
  if (!isDesktop()) {
    if (id === current.value.id) return Promise.resolve({ ok: true });
    return Promise.resolve({ ok: false, code: "failed", message: "Switching needs the Mini desktop app." });
  }
  // Posted even for the environment this page shows: the desktop may be restoring this window to another one (or
  // failed to), and only the desktop knows; it answers a switch to what the window already shows at once.
  pending?.({ ok: false, code: "superseded", message: "" });
  return new Promise<SwitchResult>((resolve) => {
    pending = resolve;
    postDesktop({ type: "environment.switch", id });
  });
}

/** Exposed as `window.__MINI_SHELL__.environmentResult`: the desktop's reply `{ok:true}` or `{ok:false, code, message}`. */
function receiveEnvironmentResult(raw: unknown): boolean {
  const settle = pending;
  if (!settle || typeof raw !== "object" || raw === null) return false;
  pending = undefined;
  const r = raw as { ok?: unknown; code?: unknown; message?: unknown };
  settle(r.ok === true ? { ok: true } : {
    ok: false,
    code: typeof r.code === "string" ? r.code : "failed",
    message: typeof r.message === "string" ? r.message : "",
  });
  return true;
}

if (typeof window !== "undefined") {
  const w = window as Window & { __MINI_SHELL__?: Record<string, unknown> };
  const hook = () => { w.__MINI_SHELL__ = Object.assign(w.__MINI_SHELL__ ?? {}, { environmentResult: receiveEnvironmentResult }); };
  hook();
  // main.tsx replaces `__MINI_SHELL__` after the imports ran (as occlusion.ts does): add ours again once it did.
  queueMicrotask(hook);
  setTimeout(hook, 0);
}

const LABELS: Record<LinkState["state"], string> = {
  connected: "connected",
  connecting: "connecting…",
  offline: "offline",
  revoked: "pair again",
  mismatch: "update needed",
  "port-in-use": "port in use",
};
export function linkLabel(link: LinkState): string {
  return LABELS[link.state];
}

/**
 * The note under the badge while the link is down (SYN-10): when this window last had the other computer, from the host's
 * `lastConnectedAt`. Nothing while connected, or when the host has no time for it.
 */
export function lastConnectedNote(link: LinkState, at: number | null | undefined, now = Date.now()): string | undefined {
  if (link.state === "connected" || link.state === "connecting" || typeof at !== "number" || !Number.isFinite(at) || at <= 0) return undefined;
  const when = new Date(at);
  const time = when.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const sameDay = new Date(now).toDateString() === when.toDateString();
  return `Last connected ${sameDay ? time : `${when.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`}. What you see may be out of date.`;
}

/**
 * SYN-09: the tag every pane header of a window bound to a remote environment wears ("· on studio-mac" with a link glyph),
 * or null in a window on this computer. A bound window is served by the other computer's host, so every view in it runs
 * there. The name comes from another computer: it is only ever drawn as text.
 */
export interface PaneEnvironmentTag { text: string; title: string; state: LinkState["state"] }
export function paneEnvironmentTag(env: MiniEnvironment, link: LinkState): PaneEnvironmentTag | null {
  if (env.kind !== "remote") return null;
  const name = env.name.trim() || "another computer";
  return { text: `on ${name}`, title: `Runs on ${name} (${linkLabel(link)}). This window is bound to that environment.`, state: link.state };
}
export const paneEnvironment: ReadonlySignal<PaneEnvironmentTag | null> = computed(() => paneEnvironmentTag(current.value, currentLink.value));
