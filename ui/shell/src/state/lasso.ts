// Lasso, the shell's side (docs/superpowers/specs/2026-11-26-lasso-design.md, part 2): the person's shortcut prefs (core setting
// `lasso`), the selection an app reported, and running a shortcut on it. The pure model is lassoActions.ts; the panel that draws
// all this is frame/Lasso.tsx. Every side effect goes through `LassoDeps`, so the run logic is tested without a shell.
import { signal } from "@preact/signals";
import type { InvokeRequest, InvokeResponse, LassoRunAction } from "@mini/types";
import { parseSelectionWords, SELECTION_WORDS, type SelectionWords } from "@mini/sdk";
import type { SeamPlace } from "@mini/types/seam";
import { api, explain } from "../api/client";
import { callFrame, frameById } from "../frame/bridge";
import { sendIntent } from "../frame/IntentChooser";
import {
  actionInputFor, BUILTIN_ACTIONS, DEFAULT_PREFS, freeTextPrompt, LASSO_KEY, NOTES_CAPTURE, parsePrefs, promptFor, serializePrefs, urlFor,
  type LassoAction, type LassoContext, type LassoPrefs,
} from "./lassoActions";
import { openUrl } from "./openUrl";
import { appById, eventTaps, readSetting, failToast, toast } from "./store";

export interface Box { x: number; y: number; w: number; h: number }

// ---------------------------------------------------------------- prefs

export const lassoPrefs = signal<LassoPrefs>(DEFAULT_PREFS);

/** Read the saved shortcuts. Before sign-in (or offline) there is nothing to read and the built-ins stay. */
export async function loadLassoPrefs(): Promise<void> {
  const s = await api.coreSettings().catch(() => null);
  if (!s) return;
  const next = parsePrefs(readSetting<unknown>(s as Record<string, unknown>, LASSO_KEY, null));
  if (JSON.stringify(next) !== JSON.stringify(lassoPrefs.peek())) lassoPrefs.value = next;
}

let wired = false;
/** Load once and again whenever another window changes the setting. */
export function wireLassoPrefs(): void {
  if (wired) return;
  wired = true;
  void loadLassoPrefs();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.includes(LASSO_KEY)) void loadLassoPrefs();
  });
}

/** Keep `p` and store it under its own key (the other settings are not sent, so they are not touched); on failure the earlier prefs come back. */
export async function saveLassoPrefs(p: LassoPrefs): Promise<void> {
  const before = lassoPrefs.peek();
  lassoPrefs.value = p;
  try { await api.saveCoreSettings({ [LASSO_KEY]: serializePrefs(p) }); } catch (e) { lassoPrefs.value = before; failToast(e); }
}

// ---------------------------------------------------------------- selection

export interface LassoSelection {
  app: string; appName?: string; kind: "text" | "image"; text: string; image?: { mediaType: string; data: string };
  /** Shell viewport, CSS pixels. */
  rect: Box; url?: string; title?: string;
  /** The pane (layout item id) the selection was made in, when the shell knows it: a send records it as the seam's source (Living seams). */
  item?: string;
  /** It was selected in a field or a page being written, where text can be put in its place. */
  editable?: boolean;
  /**
   * Living seams: where in its app the text was selected, as the app's own view params (`mini.seam.place`, ids only), kept
   * only with the lab on (`seamQuote.ts` `selectionSeamPlace`). A quote across a seam records it, and so does a send from the
   * card (round sixty-two: a shortcut that sends an intent, or an answer handed to the Agent), so the ledger's "Go to
   * where it came from" hands it back to that pane alone, on the person's press.
   */
  place?: SeamPlace;
  /** The app can show where these words come from; the card then has a row for it (`askWhereFrom`). */
  whereFrom?: true;
}

export const lassoSelection = signal<LassoSelection | null>(null);
/** Set by `openLassoWith`: the panel opens at once (a region capture is not a drag in progress). */
export const lassoImmediate = signal(false);
/** True while the panel itself holds focus (the panel reports it); see `holdsLasso`. */
export const lassoPanelFocused = signal(false);

/** The same thing selected in the same app and pane: only where it sits (or the page's title) may differ. */
const sameContent = (a: LassoSelection | null, b: LassoSelection): boolean =>
  !!a && a.app === b.app && a.item === b.item && a.kind === b.kind && a.text === b.text && a.image?.data === b.image?.data;

export function setLassoSelection(sel: LassoSelection | null): void {
  const prev = lassoSelection.peek();
  lassoSelection.value = sel;
  // Scrolling or resizing reports the same selection again from a new place: the panel follows it and keeps what it shows.
  if (sel && sameContent(prev, sel)) return;
  lassoImmediate.value = false;
  // A new selection is a new question: an old answer or error does not stay under it (a run in flight is left alone).
  if (sel && lassoRun.peek().status !== "running" && lassoRun.peek().status !== "idle") lassoRun.value = IDLE;
}

/** Why a "selection cleared" report is not obeyed: typing in the panel moves focus out of the app, which then reports an empty selection. */
export const holdsLasso = (focused: boolean, status: LassoRunState["status"]): boolean => focused || status !== "idle";

/** The app reported no selection: close the panel, unless it is being used (`holdsLasso`). With an app id only that app's selection goes. */
export function clearLassoSelection(app?: string): void {
  const cur = lassoSelection.peek();
  if (!cur || (app && cur.app !== app)) return;
  if (holdsLasso(lassoPanelFocused.peek(), lassoRun.peek().status)) return;
  lassoSelection.value = null;
}

/** Close for good (Escape, an outside press, a finished shortcut): clears whatever the hold would keep, and abandons a run in flight. */
export function closeLasso(): void {
  token++;
  lassoPanelFocused.value = false;
  lassoRun.value = IDLE;
  lassoImmediate.value = false;
  lassoSelection.value = null;
}

/** Back from an answer or an error to the list of shortcuts. */
export function resetLassoRun(): void {
  if (lassoRun.peek().status !== "running") lassoRun.value = IDLE;
}

/** Open the panel on something that is not a text selection (the region capture's image). */
export function openLassoWith(sel: LassoSelection): void {
  token++;
  lassoRun.value = IDLE;
  lassoSelection.value = sel;
  lassoImmediate.value = true;
}

// ---------------------------------------------------------------- placement

/** An app's rect (its own viewport) to the shell viewport. `frame` is the iframe's bounding box, `layout` its layout size: their ratio is any scale the shell puts on it (zoom). */
export function toShellRect(frame: { left: number; top: number; width: number; height: number }, layout: { w: number; h: number }, rect?: Box): Box {
  const sx = layout.w > 0 ? frame.width / layout.w : 1, sy = layout.h > 0 ? frame.height / layout.h : 1;
  // No rect (an app that cannot say where): the top middle of the frame.
  if (!rect) return { x: frame.left + frame.width / 2, y: frame.top, w: 0, h: 0 };
  // Kept inside the frame: a selection scrolled half out of view still anchors on the part that shows.
  const x0 = Math.min(Math.max(frame.left + rect.x * sx, frame.left), frame.left + frame.width), y0 = Math.min(Math.max(frame.top + rect.y * sy, frame.top), frame.top + frame.height);
  const x1 = Math.min(Math.max(frame.left + (rect.x + rect.w) * sx, frame.left), frame.left + frame.width), y1 = Math.min(Math.max(frame.top + (rect.y + rect.h) * sy, frame.top), frame.top + frame.height);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export type Side = "below" | "above" | "right" | "left" | "over";
/**
 * Where the panel goes: just below the selection, above it when there is no room, beside it when neither fits, always inside the viewport by
 * `margin`. Only when the viewport is too small for any of those does it overlap the selection (`over`), on the roomier side.
 */
export function placePanel(sel: Box, size: { w: number; h: number }, vp: { w: number; h: number }, margin = 8, gap = 8): { left: number; top: number; side: Side } {
  const clampX = (x: number) => Math.max(margin, Math.min(x, vp.w - size.w - margin));
  const clampY = (y: number) => Math.max(margin, Math.min(y, vp.h - size.h - margin));
  const below = sel.y + sel.h + gap, above = sel.y - gap - size.h, right = sel.x + sel.w + gap, leftOf = sel.x - gap - size.w;
  if (below + size.h + margin <= vp.h) return { left: clampX(sel.x), top: below, side: "below" };
  if (above >= margin) return { left: clampX(sel.x), top: above, side: "above" };
  if (right + size.w + margin <= vp.w) return { left: right, top: clampY(sel.y), side: "right" };
  if (leftOf >= margin) return { left: leftOf, top: clampY(sel.y), side: "left" };
  const roomBelow = vp.h - (sel.y + sel.h), roomAbove = sel.y;
  return { left: clampX(sel.x), top: clampY(roomBelow >= roomAbove ? below : above), side: "over" };
}

// ---------------------------------------------------------------- running

export interface LassoRunState {
  status: "idle" | "running" | "done" | "error";
  label?: string; answer?: string; error?: string; conversationId?: string;
}
const IDLE: LassoRunState = { status: "idle" };
export const lassoRun = signal<LassoRunState>(IDLE);

/** The Agent app (apps/agent/manifest.json): the answer in the panel is its `agent.ask.v1` action. */
export const AGENT_APP = "dev.mini.agent";
export const AGENT_ASK = "agent.ask.v1";

export interface LassoDeps {
  copy(text: string): Promise<void>;
  toast(text: string, opts?: { icon?: string }): void;
  openUrl(url: string): boolean;
  /** Deliver an intent as the app the selection came from (frame/IntentChooser.tsx: handlers, remembered choice, approvals). */
  /** `place` (Living seams): where in its app the selection was made, ids only, for the seam's "Go to where it came from". */
  sendIntent(from: string, intent: string, data: Record<string, unknown>, handler?: string, fromItem?: string, place?: SeamPlace, choose?: boolean): Promise<{ ok: boolean }>;
  /** The selected words as the app they are in keeps them, with the way back to them; null when it has nothing to add. */
  words(item: string, app: string): Promise<SelectionWords | null>;
  invoke(r: InvokeRequest): Promise<InvokeResponse>;
  agentInstalled(): boolean;
  /** How long an answer in the panel may take, ms. */
  timeoutMs: number;
}

/** How long the app has to give its own words; past it the plain ones go. */
const WORDS_MS = 1500;

export const realDeps: LassoDeps = {
  copy: (text) => navigator.clipboard.writeText(text),
  toast: (text, opts) => { toast(text, opts); },
  openUrl: (url) => openUrl(url),
  sendIntent: (from, intent, data, handler, fromItem, place, choose = false) => sendIntent(from, intent, data, choose, handler, fromItem, place),
  words: async (item, app) => {
    const ctx = frameById(item);
    if (!ctx?.ready || ctx.appId !== app) return null;
    const got = await callFrame(ctx, SELECTION_WORDS, {}, WORDS_MS);
    return got.error ? null : parseSelectionWords(got.output);
  },
  invoke: (r) => api.invoke(r),
  agentInstalled: () => !!appById.value.get(AGENT_APP)?.enabled,
  timeoutMs: 120_000,
};

/** Bumped by every run and by closing: a run whose token is old shows nothing, so closing the panel mid-run leaves no late writes. */
let token = 0;

const ctxOf = (s: LassoSelection): LassoContext => ({ kind: s.kind, text: s.text, app: s.app, ...(s.appName ? { appName: s.appName } : {}), ...(s.url ? { url: s.url } : {}), ...(s.title ? { title: s.title } : {}) });
const noteTitle = (s: LassoSelection) => (s.title?.trim() || s.text.replace(/\s+/g, " ").trim().slice(0, 60) || "Note");
const afterMs = (p: Promise<unknown>, ms: number): Promise<"timeout"> => new Promise((res) => { const t = setTimeout(() => res("timeout"), ms); void p.finally(() => clearTimeout(t)).catch(() => {}); });

/**
 * What Notes is handed to quote and cite itself, when the app said where the words are (a PDF and its page): the words alone, and the
 * place, so the note's source opens it again. Null when it did not say.
 */
export function passageData(sel: LassoSelection, words: SelectionWords | null): Record<string, unknown> | null {
  const at = words?.source;
  if (!words || (at?.kind !== "document" && at?.kind !== "page")) return null;
  const title = at.title || words.title || sel.title?.trim();
  return {
    text: words.plain ?? sel.text, ...(title ? { title, sourceTitle: title } : {}), ...(sel.appName ? { app: sel.appName } : {}),
    ...(at.kind === "page" ? { url: at.url } : { path: at.path, ...(at.page ? { page: at.page } : {}) }),
  };
}

/** Run a shortcut (or the text the person typed) on the current selection. A second call while one is running is ignored. */
export async function runLasso(what: LassoAction | { typed: string }, d: LassoDeps = realDeps): Promise<void> {
  const sel = lassoSelection.peek();
  if (!sel || lassoRun.peek().status === "running") return;
  const mine = ++token;
  const live = () => mine === token;
  const show = (r: LassoRunState) => { if (live()) lassoRun.value = r; };
  const finish = () => { if (live()) closeLasso(); };
  const ctx = ctxOf(sel);
  const label = "typed" in what ? "Ask" : what.label;
  const run = "typed" in what ? null : what.run;
  try {
    if (run?.kind === "copy") {
      if (!sel.text) { d.toast("There is no text to copy.", { icon: "warn" }); return; }
      await d.copy(sel.text);
      d.toast("Copied", { icon: "check" });
      finish();
      return;
    }
    if (run?.kind === "url") {
      const url = urlFor(what as LassoAction, ctx);
      if (!url) { d.toast("This shortcut's address needs a web link and some text to search for.", { icon: "warn" }); return; }
      d.openUrl(url);
      finish();
      return;
    }
    if (run?.kind === "intent") {
      show({ status: "running", label });
      // `share.text` (the "Save to Notes" sheet, or any app that takes text) names where the text came from: the page or file's
      // title and the app, so the sheet cites it; the title is never made up from the text. Other intents keep their shape.
      // "Send to…" asks the app for the words as it keeps them: a checklist with its boxes, and the way back (CONTRACT § 5).
      const words = (run.choose || run.handler === NOTES_CAPTURE) && run.intent === "share.text" && sel.item ? await d.words(sel.item, sel.app).catch(() => null) : null;
      if (!live()) return;
      const passage = run.handler === NOTES_CAPTURE && !run.choose ? passageData(sel, words) : null;
      const own = run.choose && words ? { text: words.text, ...(words.title ? { title: words.title } : {}), ...(words.back ? { back: words.back } : {}) } : null;
      const data: Record<string, unknown> = passage ?? (own ? { ...own, ...(!own.title && sel.title?.trim() ? { title: sel.title.trim() } : {}), ...(sel.url ? { url: sel.url } : {}), ...(sel.appName ? { app: sel.appName } : {}) }
        : run.intent === "share.text"
        ? { text: sel.text, ...(sel.title?.trim() ? { title: sel.title.trim(), sourceTitle: sel.title.trim() } : {}), ...(sel.url ? { url: sel.url } : {}), ...(sel.appName ? { app: sel.appName } : {}) }
        : { text: sel.text, title: noteTitle(sel), ...(sel.url ? { url: sel.url } : {}) });
      await (run.choose ? d.sendIntent(sel.app, run.intent, data, run.handler, sel.item, sel.place, true)
        : sel.item && sel.place ? d.sendIntent(sel.app, run.intent, data, run.handler, sel.item, sel.place)
        : sel.item ? d.sendIntent(sel.app, run.intent, data, run.handler, sel.item) : d.sendIntent(sel.app, run.intent, data, run.handler));
      finish();
      return;
    }
    if (run?.kind === "action") {
      const input = actionInputFor(what as LassoAction, ctx);
      if (!input.ok) { show({ status: "error", label, error: input.error }); return; }
      show({ status: "running", label });
      const r = await d.invoke({ action: run.action, input: input.input });
      if (r.status === "ok") show({ status: "done", label, answer: "Done." });
      else if (r.status === "pending") show({ status: "done", label, answer: "Waiting for your approval in Requests." });
      else show({ status: "error", label, error: r.error?.message ?? "That did not work." });
      return;
    }
    // A prompt: a shortcut's template or the typed text, answered in the panel or in the Agent.
    const prompt = run?.kind === "prompt" ? promptFor(what as LassoAction, ctx) : freeTextPrompt((what as { typed: string }).typed, ctx);
    // `agent.ask.v1` takes no image, so a picture always goes to the Agent app (where it travels as an attachment).
    const mode = sel.kind === "image" ? "agent" : run?.kind === "prompt" && run.answer ? run.answer : lassoPrefs.peek().answer;
    if (mode === "agent") {
      show({ status: "running", label });
      const attach = sel.image ? { attachments: [{ kind: "image", title: "Selected region", mediaType: sel.image.mediaType, data: sel.image.data }] } : {};
      await (sel.item && sel.place ? d.sendIntent(sel.app, "ask.agent", { prompt, ...attach }, undefined, sel.item, sel.place)
        : sel.item ? d.sendIntent(sel.app, "ask.agent", { prompt, ...attach }, undefined, sel.item) : d.sendIntent(sel.app, "ask.agent", { prompt, ...attach }));
      finish();
      return;
    }
    if (!d.agentInstalled()) { show({ status: "error", label, error: "The Agent app is not installed, so there is nobody to answer here. Get it from the Library." }); return; }
    show({ status: "running", label });
    const call = d.invoke({ action: AGENT_ASK, input: { prompt } });
    const r = await Promise.race([call, afterMs(call, d.timeoutMs)]);
    if (r === "timeout") { show({ status: "error", label, error: "The Agent is taking too long. Try again, or ask in the Agent app." }); return; }
    if (r.status === "pending") { show({ status: "error", label, error: "The Agent is waiting for your approval in Requests." }); return; }
    if (r.status === "denied") { show({ status: "error", label, error: r.error?.message ?? "The Agent could not answer." }); return; }
    const out = (r.output ?? {}) as { text?: unknown; conversationId?: unknown; status?: unknown };
    const text = typeof out.text === "string" ? out.text.trim() : "";
    if (out.status === "error") show({ status: "error", label, error: text || "The Agent could not answer." });
    else if (!text) show({ status: "error", label, error: "The Agent gave no answer." });
    else show({ status: "done", label, answer: text, ...(typeof out.conversationId === "string" ? { conversationId: out.conversationId } : {}) });
  } catch (e) {
    show({ status: "error", label, error: explain(e) });
  }
}

// ---------------------------------------------------------------- from another menu (flow BRW-21)

/**
 * The card's shortcut `id` as a press on its row would run it: the person's own version when they kept one (an edited prompt), else the
 * built-in. With the card turned off in Settings there is no panel to answer in, so a prompt's answer goes to the Agent instead.
 */
export function lassoActionFor(prefs: LassoPrefs, id: LassoRunAction): LassoAction | null {
  const a = prefs.actions.find((x) => x.id === id && x.run.kind === "prompt") ?? BUILTIN_ACTIONS.find((x) => x.id === id) ?? null;
  if (!a) return null;
  return !prefs.enabled && a.run.kind === "prompt" ? { ...a, run: { ...a.run, answer: "agent" } } : a;
}

/**
 * The Browser's right-click menu ran Summarize, Translate or Explain on its selection: the card opens on that text at once (where the
 * menu was) and runs the same shortcut through `runLasso`, so the answer, the errors and the Agent hand-off are the card's own. A run
 * already in flight is left alone.
 */
export async function runLassoOn(sel: LassoSelection, id: LassoRunAction, d: LassoDeps = realDeps): Promise<void> {
  if (lassoRun.peek().status === "running" || sel.kind !== "text" || !sel.text.trim()) return;
  const action = lassoActionFor(lassoPrefs.peek(), id);
  if (!action) return;
  openLassoWith(sel);
  await runLasso(action, d);
}
