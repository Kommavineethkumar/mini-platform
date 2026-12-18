// An app's navigation bar in the top band (docs/design/browser-chrome-in-topbar.md). The Browser publishes a validated `toolbar.state`
// (bridgeMsg.ts); this file keeps the states per view, decides which view owns the band (`bandView`), tells every such view whether its own
// bar should step aside (`toolbar.hosted`), sends the band's presses back as `toolbar.*` commands, and stores the person's choices
// (`toolbar.items.<appId>`, `toolbar.multipane`). The screen is frame/BrowserBand.tsx.
import { computed, effect, signal } from "@preact/signals";
import { TOOLBAR_ITEMS_PREFIX, TOOLBAR_MULTIPANE_KEY, bandOwner, chromeTier, hasToolbarChoices, moveItem, placeItems, setPlacement, toolbarSettingKey, type BandCandidate, type ChromeTier, type Placement, type ToolbarItem, type ToolbarState } from "@mini/types/toolbar";
import { api } from "../api/client";
import { callFrame, frameById, tapFrameMessages } from "../frame/bridge";
import { columnSlots, columns, shownColumn, type ShellLayout } from "./layout";
import { lockedNow } from "./audience";
import { FRAME_FIELD } from "./frameOptions";
import { packFrame } from "./themePack";
import { cardInk, hostedColor } from "./cardInk";
import { BROWSER_APP } from "./intentTile";
import { appById, eventTaps, focusedId, isRuntimeWindow, layout, maxPanes, sidebarMode, sidebarShown, failToast, toast, winW } from "./store";

/** What each view's app published, by view (item) id. */
export const toolbarStates = signal<Readonly<Record<string, ToolbarState>>>({});
/** The app whose ordered tabs are visible in the persistent, focused sidebar. */
export const sidebarTabsFor = signal<string | null>(null);
import { sidebarGlidingOut } from "../frame/sidebarSlide";
// Keep progress and title changes from invalidating the sidebar's entire row list.
const horizontalIds = computed(() => {
  const l = layout.value;
  return columns(l).slice(0, Math.min(l.mode, maxPanes.value)).filter(({ id }) => {
    const mode = toolbarStates.value[id]?.tabStrip;
    return mode === "always" || (mode === "auto" && !sidebarShown.value && !sidebarGlidingOut.value);
  }).map(({ appId }) => appId).join("\n");
});
export const horizontalTabApps = computed(() => new Set(horizontalIds.value.split("\n").filter(Boolean)));
const needsTabChip = (appId: string) => sidebarMode.value !== "full" && !sidebarGlidingOut.value && !horizontalTabApps.value.has(appId);
/** The view that owned the band last, so focus moving to another pane does not hand the band back (and resize the page). */
const lastOwner = signal<string | null>(null);
/** Bumped when an app asks the band to open its address field (⌘L where only the app hears it); `itemId` is the pane that should open, null in classic. */
export const addressRequest = signal<{ itemId: string | null; n: number }>({ itemId: null, n: 0 });
/** "Keep the address bar in the band while several panes are open" (default on). */
export const multipane = signal(true);
const ADDRESS_PALETTE_KEY = "toolbar.addressPalette";
export const addressPalette = signal(true);
/** `toolbar.items.<appId>` as stored. */
export const storedItems = signal<Readonly<Record<string, unknown>>>({});

// Panes reports the exact one-column stage it committed. Its layout identity prevents reuse after reflow.
export const classicSinglePane = signal<{ layout: ShellLayout; itemId: string | null } | null>(null);

const coarsePointer = () => typeof document !== "undefined" && document.documentElement.getAttribute("data-pointer") === "coarse";

export interface BandView {
  itemId: string;
  appId: string;
  state: ToolbarState;
  tier: Exclude<ChromeTier, "off">;
  /** Alone on the stage: the pane draws no header of its own (the band's pill replaces the breadcrumb). */
  solo: boolean;
  /** The band shows the tab chip (the sidebar is not showing the tabs). */
  tabChip: boolean;
}

/**
 * The toolbar the band carries now, or null (nothing published, locked, too narrow, a runtime window, several panes with the setting off,
 * or a theme frame, which hosts the toolbar itself: see `hostedBands`).
 */
export const bandView = computed<BandView | null>(() => {
  if (packFrame.value !== "classic") return null;
  if (isRuntimeWindow || lockedNow.value) return null;
  const tier = chromeTier(winW.value, coarsePointer());
  if (tier === "off") return null;
  const l = layout.value;
  const states = toolbarStates.value;
  const single = classicSinglePane.value;
  if (single) {
    if (single.layout !== l || !multipane.value) return null;
    const item = shownColumn(columnSlots(l, l.mode), focusedId.value);
    if (!item || item.id !== single.itemId || !states[item.id]) return null;
    return { itemId: item.id, appId: item.appId, state: states[item.id]!, tier, solo: true, tabChip: needsTabChip(item.appId) };
  }
  const cols = columns(l).slice(0, Math.min(l.mode, maxPanes.value));
  const id = bandOwner(cols.map((c) => ({ id: c.id, hasState: !!states[c.id] })), focusedId.value, lastOwner.peek(), multipane.value);
  const item = id ? cols.find((c) => c.id === id) : undefined;
  if (!id || !item) return null;
  return { itemId: id, appId: item.appId, state: states[id]!, tier, solo: cols.length === 1, tabChip: needsTabChip(item.appId) };
});

/** The page's own colour while a Browser is the hosted view (a string, so progress and title changes do not re-run what reads it). */
const pageColor = computed(() => hostedColor(bandView.value, BROWSER_APP));
/** The card strip's colour and ink from it, validated (cardInk.ts), else null. TopBand writes it to the shell root. */
export const pageCardInk = computed(() => cardInk(pageColor.value));

/**
 * Which panes' toolbars are drawn, by the field the frame reads from. `pane`: every pane with a toolbar. `focused`: the focused pane,
 * else the last owner, else the first with a toolbar. `none`: no pane. `classic`: the band's one owner (`bandOwner`).
 */
export function hostedIds(field: "pane" | "focused" | "none" | "classic", cols: readonly BandCandidate[], focused: string | null, previous: string | null, multipaneOn = true): string[] {
  if (field === "none") return [];
  if (field === "classic") { const id = bandOwner(cols, focused, previous, multipaneOn); return id ? [id] : []; }
  const withBar = cols.filter((c) => c.hasState).map((c) => c.id);
  if (field === "pane") return withBar;
  if (focused && withBar.includes(focused)) return [focused];
  if (previous && withBar.includes(previous)) return [previous];
  return withBar.slice(0, 1);
}

/** A frame has no "off" width tier: it counts as the smallest tier that still shows a toolbar. */
export const frameTier = (t: ChromeTier): Exclude<ChromeTier, "off"> => (t === "off" ? "tight" : t);

/**
 * The panes whose toolbar the shell is drawing, each with its view. Classic: `bandView`'s one pane. A frame hosts the toolbar itself
 * (per pane, per the focused pane, or not at all, from `FRAME_FIELD`); for a frame the width tier "off" counts as the smallest tier.
 */
export const hostedBands = computed<ReadonlyMap<string, BandView>>(() => {
  const out = new Map<string, BandView>();
  const frame = packFrame.value;
  if (frame === "classic") {
    const v = bandView.value;
    if (v) out.set(v.itemId, v);
    return out;
  }
  if (isRuntimeWindow || lockedNow.value) return out;
  const tier = frameTier(chromeTier(winW.value, coarsePointer()));
  const l = layout.value;
  const cols = columns(l).slice(0, Math.min(l.mode, maxPanes.value));
  const states = toolbarStates.value;
  const field = FRAME_FIELD[frame];
  // A field in every pane does not depend on focus or the multipane setting; reading them would rebuild every pane's view on each focus change.
  const perPane = field === "pane";
  const ids = hostedIds(field, cols.map((c) => ({ id: c.id, hasState: !!states[c.id] })), perPane ? null : focusedId.value, perPane ? null : lastOwner.peek(), perPane ? true : multipane.value);
  for (const id of ids) {
    const item = cols.find((c) => c.id === id);
    const state = states[id];
    if (item && state) out.set(id, { itemId: id, appId: item.appId, state, tier, solo: cols.length === 1, tabChip: needsTabChip(item.appId) });
  }
  return out;
});

const placedCache = new WeakMap<readonly ToolbarItem[], { stored: unknown; result: ReturnType<typeof placeItems> }>();

/** Where each of a view's items sits (band, menu, hidden), from what the app published and what the person chose. */
export const placedFor = (view: BandView) => {
  const items = view.state.items;
  const stored = storedItems.value[toolbarSettingKey(view.appId)];
  const cached = placedCache.get(items);
  if (cached && cached.stored === stored) return cached.result;
  const result = placeItems(items, stored);
  placedCache.set(items, { stored, result });
  return result;
};

/** True while the band carries a toolbar and the window leaves no room for the pane-count buttons that cannot do anything (one pane only). */
export const bandHidesLayouts = computed(() => !!bandView.value && maxPanes.value === 1);

/** The pill is drawn in place of the title; the band's breadcrumb for a lone pane steps aside. */
export const bandReplacesTitle = computed(() => !!bandView.value);

// ---------------------------------------------------------------- wiring

/** How long to wait for a view to report that it heard `toolbar.hosted`, and how many times to ask. */
const HOSTED_WAIT_MS = 1200;
const HOSTED_TRIES = 4;

let wired = false;
export function wireToolbar(): void {
  if (wired) return;
  wired = true;

  tapFrameMessages((ctx, msg) => {
    if (msg.type === "toolbar.state") {
      const next = { ...toolbarStates.peek() };
      if (msg.state) next[ctx.itemId] = msg.state; else delete next[ctx.itemId];
      toolbarStates.value = next;
    } else if (msg.type === "toolbar.omnibox" && hostedBands.peek().has(ctx.itemId)) {
      // In a frame every pane has its own field, so the request names the pane that should open; classic has one field.
      const framed = packFrame.peek() !== "classic";
      const focused = focusedId.peek();
      const itemId = framed ? (focused && hostedBands.peek().has(focused) ? focused : ctx.itemId) : null;
      addressRequest.value = { itemId, n: addressRequest.peek().n + 1 };
    }
  });

  // Remember who owned the band; forget states of views that are gone. A view that left the layout but is parked (hidden, alive)
  // keeps its state: it will not publish again when it comes back, since nothing in it changed.
  effect(() => { const ids = [...hostedBands.value.keys()]; if (ids.length === 1) lastOwner.value = ids[0] ?? null; });
  effect(() => {
    const ids = new Set(layout.value.items.map((i) => i.id));
    const states = toolbarStates.peek();
    const gone = Object.keys(states).filter((k) => !ids.has(k) && !frameById(k));
    if (gone.length) { const next = { ...states }; for (const k of gone) delete next[k]; toolbarStates.value = next; }
  });

  // Tell each published view whether its own bar steps aside, and whether its tab strip does too. The view reports what it is doing in
  // every state it publishes, so this does not trust that a command was heard: a parked view that comes back, a reloaded document or a
  // lost message all show up as a state that disagrees, and the command goes out again (a few times, a moment apart).
  const sent = new Map<string, { key: string; at: number; tries: number }>();
  const retry = new Map<string, ReturnType<typeof setTimeout>>();
  const settle = (id: string) => {
    const st = toolbarStates.peek()[id];
    clearTimeout(retry.get(id)); retry.delete(id);
    if (!st) { sent.delete(id); return; }
    // A view that is not on screen (parked) keeps what it was told: it is invisible, and telling it to show its bar would only make that
    // bar flash when the view comes back and the band takes it again.
    if (!columns(layout.peek()).some((c) => c.id === id)) return;
    const v = hostedBands.peek().get(id);
    const on = !!v, tabs = !!v && (v.tabChip || (v.solo && sidebarTabsFor.value === v.appId));
    if (!!st.hosted === on && !!st.hostedTabs === tabs) { sent.delete(id); return; }
    const ctx = frameById(id);
    if (!ctx) return;
    const key = `${on}|${tabs}`;
    const prev = sent.get(id);
    const tries = prev?.key === key ? prev.tries : 0;
    if (tries >= HOSTED_TRIES) return;
    if (prev?.key === key && Date.now() - prev.at < HOSTED_WAIT_MS) { retry.set(id, setTimeout(() => settle(id), HOSTED_WAIT_MS)); return; }
    sent.set(id, { key, at: Date.now(), tries: tries + 1 });
    void callFrame(ctx, "toolbar.hosted", { on, tabs }, 8000);
    retry.set(id, setTimeout(() => settle(id), HOSTED_WAIT_MS + 50));
  };
  effect(() => {
    void hostedBands.value;
    const states = toolbarStates.value;
    for (const id of Object.keys(states)) settle(id);
    // A view that took its state back (or is gone) starts from nothing next time.
    for (const id of [...sent.keys(), ...retry.keys()]) if (!states[id]) { sent.delete(id); clearTimeout(retry.get(id)); retry.delete(id); }
  });

  const load = async () => {
    const s = await api.coreSettings().catch(() => null);
    if (!s) return;
    storedItems.value = Object.fromEntries(Object.entries(s).filter(([k]) => k.startsWith(TOOLBAR_ITEMS_PREFIX)));
    multipane.value = s[TOOLBAR_MULTIPANE_KEY] !== false;
    addressPalette.value = s[ADDRESS_PALETTE_KEY] !== false;
  };
  void load();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => typeof k === "string" && (k.startsWith(TOOLBAR_ITEMS_PREFIX) || k === TOOLBAR_MULTIPANE_KEY || k === ADDRESS_PALETTE_KEY))) {
      void load();
    }
  });
}

// ---------------------------------------------------------------- presses

/** Send one command to the app that owns the band. Resolves with its answer, or null when it did not answer. */
export async function toolbarCall<T = unknown>(itemId: string, name: string, args: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<T | null> {
  const ctx = frameById(itemId);
  if (!ctx) return null;
  const r = await callFrame(ctx, name, args, timeoutMs);
  if (r.error) { if (r.error.code !== "timeout") toast(r.error.message ?? "That didn't work.", { icon: "warn" }); return null; }
  return (r.output ?? null) as T | null;
}

/** Most characters Paste and go sends (keep equal to `PASTE_MAX` in apps/browser/src/core/omnibox.ts, which checks it again: a copy of a whole page is not an address). */
export const PASTE_MAX_SHELL = 32768;

/**
 * Paste and go from the address bar's menu: the clipboard is read here, once, on the person's press (the app's iframe has no way to
 * ask), and the text goes to the app, which opens it as if it had been typed and sent with Return. Nothing is sent when there is
 * nothing to send; the person is told why instead. Call it straight from the press, before any other await.
 */
export async function pasteIntoBar(itemId: string, tabId?: string | null): Promise<void> {
  let text: string | undefined;
  try { text = await navigator.clipboard?.readText(); } catch { text = undefined; }
  if (typeof text !== "string") { toast("Mini could not read the clipboard. Paste into the address field yourself.", { quiet: true }); return; }
  if (text.length > PASTE_MAX_SHELL) { toast("The clipboard has too much text to open or search.", { quiet: true }); return; }
  if (!text.trim()) { toast("The clipboard has no text to open.", { quiet: true }); return; }
  await toolbarCall(itemId, "toolbar.paste", { text, ...(tabId !== undefined ? { tabId } : {}) });
}

// ---------------------------------------------------------------- the person's choices

async function save(key: string, value: unknown): Promise<void> {
  const before = storedItems.value;
  const next = { ...before };
  if (value) next[key] = value; else delete next[key];
  storedItems.value = next;
  try { await api.saveCoreSettings({ [key]: value ?? null }); } catch (e) { storedItems.value = before; failToast(e); }
}

const storedOf = (appId: string) => storedItems.value[toolbarSettingKey(appId)];
// Two panes of one app publish the same items, so the first hosted pane of the app speaks for all of them.
const declared = (appId: string): ToolbarItem[] => [...hostedBands.peek().values()].find((v) => v.appId === appId)?.state.items ?? [];

export const placeToolbarItem = (appId: string, id: string, to: Placement) => save(toolbarSettingKey(appId), setPlacement(declared(appId), storedOf(appId), id, to));
export const moveToolbarItem = (appId: string, id: string, to: number) => save(toolbarSettingKey(appId), moveItem(declared(appId), storedOf(appId), id, to));
export const resetToolbarItems = (appId: string) => save(toolbarSettingKey(appId), null);
export const hasToolbarItemChoices = (appId: string) => hasToolbarChoices(storedOf(appId));
export async function setAddressPalette(on: boolean): Promise<void> {
  const before = addressPalette.value;
  addressPalette.value = on;
  try { await api.saveCoreSettings({ [ADDRESS_PALETTE_KEY]: on }); }
  catch (e) { addressPalette.value = before; failToast(e); }
}

export async function setMultipane(on: boolean): Promise<void> {
  const before = multipane.value;
  multipane.value = on;
  try { await api.saveCoreSettings({ [TOOLBAR_MULTIPANE_KEY]: on }); } catch (e) { multipane.value = before; failToast(e); }
}

/** The app's name for the Customize dialog. */
export const toolbarAppName = (appId: string) => appById.value.get(appId)?.manifest.name ?? appId;

