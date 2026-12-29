// Intents (CONTRACT § 3.8): `intent.send` from an app frame → the native chooser → delivery → `intent.result`.
//
// The shell lists the handlers installed in the context (GET /api/v1/intents, the sender's own left out and
// handlers whose URL schemes do not fit dropped), shows them in a kit Dialog (so native pages are occluded like
// for any overlay): icon, app name, handler title; ↑/↓ and ↵, ⌘1–9 picks, typing finds an app, Esc cancels. The app used last for this
// kind of thing leads (state/intentLast.ts, on this device, ids only), and text or a link can be copied instead. "Always use this" is
// remembered per intent in the core setting `intents.defaults` (a link sent with `open.url` per kind of link: web, mail, file; flow BRW-24,
// changeable in Settings › General; a file sent with `open.file` per kind of file); what only one app can open or show goes there without asking, and so does
// anything only one view of Mini's own takes (state/intents.ts `onlyView`). A remembered handler is used without asking
// (unless the sender passed `choose: true`), and the toast after it offers "Change". An app that did not come with Mini is always
// asked about a website it opens (`asksForSite`), and "Always use this" is not offered there. Delivery is the host's
// (POST /api/v1/intents/deliver): an action runs as the sending app, so the receiver's rules apply; a view is
// opened with `params: {intent, data}`. After an action the notice offers Open when the handler's manifest says which of its views
// shows what it made (`result`). The sender only learns the chosen handler's id, never `open`. An app that needs a step
// first (Remote with no phone paired) stands last and says so; one that cannot work here at all is not offered (`offered`).
import * as MINI from "@mini/types/appIds";
import { livePhones, type PairedPhones } from "../../../../apps/remote/src/phones";
import type { Context, IntentHandler } from "@mini/types";
import type { SeamPlace } from "@mini/types/seam";
import { api, explain, hostUrl, shellToken } from "../api/client";
import { canAskAbout, openAppAsks } from "../state/appAsksOpen";
import { askingApp } from "../state/askWords";
import { expectGlowOpen } from "../state/glowOpen";
import { activeWorkspaceId, appById, openView, readSetting, relaySessionId, failToast, toast } from "../state/store";
import { DEFAULTS_KEY, asksForSite, choiceDoing, choiceNoun, defaultKey, fileFacts, fitting, mayAnswer, needsFacts, noAppWords, noteHanded, onlyView, opensDirectly, SHOW_RECORD, showsRecord, pinnedView, pressedAction, ranked, rememberedChoice, offered, type Fact, type Offered, withDefault } from "../state/intents";
import { lastHandler, noteHandler, usedHandlers } from "../state/intentLast";
import { labMakeApp, labsKnown } from "../state/labSignals";
import { labOn } from "../state/labs";
import { personalWorkspace } from "../state/miseStore";
import { recordIntentSeam } from "../state/seamsSession";
import { openOutside } from "../state/openOutside";
import { recordWent, wireWentTo } from "../state/wentTo";
import { handedWords, inTurn, type Handed } from "../state/sendSeveral";
import { handleCentrally, post, type FrameCtx } from "./bridge";
import { focusAppView } from "./focusReturn";
import { wayElsewhere } from "./sendElsewhere";
import { type Choice, type Several, intentAsk, queueFull, showAsk } from "./intentAsk";
import { IntentDialog } from "./IntentDialog";
import { undoOf } from "./palette/barUndo";
import { onLinkOpen, onLinksOf } from "./wentToOpen";
import "./intents.css";

export { intentAsk };

const base = () => hostUrl().replace(/\/$/, "");
async function hostFetch<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${base()}${path}`, {
    method, headers: { Authorization: `Bearer ${shellToken()}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j?.error?.message ?? `HTTP ${r.status}`), { code: j?.error?.code ?? "internal" });
  return j as T;
}

export type Result = { ok: boolean; handler: string | null; status: string; output?: unknown; error?: { code: string; message: string } };
const reply = (ctx: FrameCtx, re: string, r: Result) => post(ctx, { type: "intent.result", re, ...r });
const fail = (code: string, message: string, status = "error"): Result => ({ ok: false, handler: null, status, error: { code, message } });

async function readDefaults(): Promise<unknown> {
  try { return readSetting<unknown>(await api.coreSettings() as Record<string, unknown>, DEFAULTS_KEY, {}); } catch { return {}; }
}
/** `key` is `defaultKey(intent, data)`: the intent, or `open.url:<kind>` for a link. */
async function saveDefault(key: string, handlerId: string | null) {
  try { await api.saveCoreSettings({ [DEFAULTS_KEY]: withDefault(await readDefaults(), key, handlerId) }); }
  catch (e) { failToast(e, { lead: "Could not remember that: " }); }
}

/** How long the chooser waits to hear whether a phone is paired before it offers the handlers that need one as they are. */
const FACTS_WAIT_MS = 1200;
/** `handlers` as they can be offered now (`offered`). The host is asked only when one of them depends on it. */
async function ready(from: IntentHandler[]): Promise<Offered[]> {
  // By the name each app goes by here: two apps with one name are told apart (state/toldApart.ts).
  const handlers = from.map((h) => { const name = appById.peek().get(h.appId)?.manifest.name; return name && name !== h.appName ? { ...h, appName: name, ...(h.title === h.appName ? { title: name } : {}) } : h; });
  if (!needsFacts(handlers)) return handlers;
  const inTime = (asked: Promise<Fact>) => Promise.race([asked, new Promise<Fact>((done) => setTimeout(() => done("yes"), FACTS_WAIT_MS))]);
  // Remote's phones are paired with the computer itself: a Mini open on another device, or a host that will not say, cannot offer them.
  const phones: Promise<Fact> = !needsFacts(handlers, "phonePaired") || relaySessionId.peek() !== null ? Promise.resolve("no")
    : hostFetch<PairedPhones>("GET", "/api/v1/remote/pairing").then((r) => (livePhones(r, Date.now()).devices?.length ? "yes" : "not-yet"), () => "no");
  // Alone, or with Shared files off, there is no team to share with, and Files is left out.
  const files: Promise<Fact> = !needsFacts(handlers, "teamFiles") || personalWorkspace.peek() ? Promise.resolve("no")
    : api.settings(MINI.files).then((s) => (labOn(s.labsShelf) ? "yes" : "no"), () => "no");
  // Nothing heard in time: offered as it is. The app itself says where it stands.
  const [phonePaired, teamFiles] = await Promise.all([inTime(phones), inTime(files)]);
  return offered(handlers, { phonePaired, teamFiles, makeApp: labMakeApp.peek() ? "yes" : "no" });
}

const UNDO_MS = 10_000;
/**
 * Takes back what `h` just made, when its app says how (CONTRACT "Undo from the bar") with an action of its own that only changes things
 * on this device: one that deletes, or that sends something out of Mini, is not run from a notice.
 */
async function undoSent(h: IntentHandler, output: unknown): Promise<(() => void) | undefined> {
  const u = undoOf(output);
  if (!u) return undefined;
  const def = await api.actions().then((all) => all.find((a) => a.id === u.action && a.appId === h.appId), () => undefined);
  if (def?.sideEffect !== "local") return undefined;
  return () => void api.invoke({ action: def.id, input: u.input }).then((r) => {
    if (r.status === "ok") toast(`Taken back in ${h.appName}.`, { icon: "check" });
    else if (r.status === "denied") toast(r.error.message, { icon: "warn" });
  }, (e) => failToast(e, { lead: "Could not take it back: " }));
}

/** What the host answers the shell alone: `open` is what opens the thing the action made (CONTRACT § 3.8, `result`). */
type Delivered = Result & { /** Its request, while it waits for the person's approval. */ request?: string; open?: { appId: string; view: string; params: Record<string, unknown> } };

/** Hand it to `h` through the host. Says nothing and never throws: `deliver` and `toSeveral` tell the person. */
export async function hand(from: string, intent: string, data: Record<string, unknown>, h: IntentHandler, fromItem?: string, place?: SeamPlace): Promise<Delivered> {
  try {
    const r = await hostFetch<Delivered>("POST", "/api/v1/intents/deliver", { from, intent, data, handler: h.id });
    // Living seams (labs): the crossing's ends and kinds only, never `data`, and where in the sending app it was made (ids
    // only), so the ledger's "Go to where it came from" leads back there; a no-op with the lab off.
    if (r.ok) {
      noteHanded(h.appId, from);
      // Which app the item went to, on this device (labs): ids only, a no-op with the lab off. The launcher sends with no pane of the app's own.
      recordWent({ from, ws: activeWorkspaceId.peek(), intent, data, handler: h, open: r.open, own: !fromItem });
      recordIntentSeam(fromItem ? { app: from, item: fromItem } : { app: from }, h.appId, intent, data, undefined, place);
    }
    return { ...r, handler: h.id };
  } catch (e) { return { ok: false, handler: h.id, status: "error", error: { code: (e as { code?: string }).code ?? "internal", message: explain(e) } }; }
}
/** What the sending app is told: never `open`. */
const answered = (r: Delivered): Result => ({ ok: r.ok, handler: r.handler, status: r.status, ...(r.output !== undefined ? { output: r.output } : {}), ...(r.error ? { error: r.error } : {}) });

async function deliver(from: string, intent: string, data: Record<string, unknown>, h: IntentHandler, remembered: boolean, fromItem?: string, place?: SeamPlace, started: Element | null = null, arrive?: "glow"): Promise<Result> {
  // The host's `view.open` does not say how the pane arrives, so the ask waits for it (state/glowOpen.ts), as for `openView`.
  const unasked = arrive && h.kind === "view" && h.view ? expectGlowOpen(h.appId, h.view) : undefined;
  const r = await hand(from, intent, data, h, fromItem, place);
  if (!r.ok) unasked?.();
  if (r.ok) {
    if (h.kind === "view") focusAppView(h.appId, undefined, started);
    const label = h.kind === "view" ? `Opened in ${h.appName}` : `Sent to ${h.appName}`;
    const made = r.open?.appId === h.appId ? r.open : undefined;
    const show = made && (() => void openView({ appId: made.appId, viewId: made.view, params: made.params, placement: "beside" }));
    const open = show && { action: "Open", onAction: show };
    if (remembered) {
      const change = () => void saveDefault(defaultKey(intent, data), null).then(() => toast("Mini will ask next time."));
      toast(`${label}. You chose it for ${choiceDoing(intent, data)}.`, open ? { ...open, second: { label: "Change", run: change } } : { action: "Change", onAction: change });
    } else if (h.kind === "action") {
      const undo = await undoSent(h, r.output);
      toast(`${label}.`, { icon: "check", ...(undo ? { action: "Undo", undo: true, onAction: undo, ttl: UNDO_MS, ...(show ? { second: { label: "Open", run: show } } : {}) } : open) });
    }
  } else sayNot(h, r);
  return answered(r);
}
const sayNot = (h: IntentHandler, r: Result) => toast(r.status === "pending" ? `${h.appName} is waiting for your approval in Requests.` : r.error?.message ?? `${h.appName} could not take it.`, { icon: "warn" });

/** How long the apps that only do something are waited for before the views open: one may be asking the person first. */
const ACTIONS_WAIT_MS = 1500;
/**
 * The same thing to each of `picked`: what only does something at the same time and first, then the views one after another, the last in
 * front. One notice names them all; an app still waiting for the person's approval by then is told of when it answered. The sending app
 * learns of the last one that took it.
 */
async function toSeveral(picked: IntentHandler[], give: (h: IntentHandler) => Promise<Result>, started: Element | null = null): Promise<Result> {
  const all = inTurn(picked), done = new Map<IntentHandler, Result>();
  const one = async (h: IntentHandler) => { done.set(h, await give(h)); };
  const acts = all.filter((h) => h.kind === "action").map((h) => ({ h, run: one(h) }));
  if (acts.length) await Promise.race([Promise.all(acts.map((a) => a.run)), new Promise((next) => setTimeout(next, ACTIONS_WAIT_MS))]);
  for (const h of all) if (h.kind === "view") await one(h);
  const front = all.filter((h) => h.kind === "view" && done.get(h)?.ok).pop();
  if (front) focusAppView(front.appId, undefined, started);
  const state = (r: Result | undefined): Handed["status"] => (r?.ok ? "ok" : !r || r.status === "pending" ? "pending" : "failed");
  const said = handedWords(all.map((h) => ({ name: h.appName, status: state(done.get(h)) })));
  toast(said.text, { icon: said.ok ? "check" : "warn" });
  for (const { h, run } of acts) if (!done.has(h)) void run.then(() => { const r = done.get(h); if (r?.ok) toast(`Sent to ${h.appName}.`, { icon: "check" }); else if (r && r.status !== "pending") sayNot(h, r); });
  const answers = all.flatMap((h) => done.get(h) ?? []), told = answers.filter((r) => r.ok).pop() ?? answers.pop();
  return told ? answered(told) : { ok: false, handler: all[0]?.id ?? null, status: "pending" };
}

/**
 * Send `intent` as app `appId`: the handlers that fit, a remembered choice, else the chooser. `only` limits it to one handler (a Lasso
 * shortcut that names one). `fromItem` is the sending pane's layout item, when known (the Living seams log), and `place` where in
 * that app the send was made (`mini.seam.place`, ids only), kept on the seam's log only with the lab on. `replyTo` limits it to one
 * app, which must have handed `appId` something in this window (`mayAnswer`). `everyTime`: ask whatever was remembered, and remember
 * nothing. `arrive`: a view this opens comes beside the app, not in its place. `pressed`: the person just pressed something in the sending app (`pressedIn`), so the one app that takes it may do it at
 * once (`pressedAction`). `here`: the place of the pane that sent it, for "Another project…" (./sendElsewhere.ts).
 * `to`: the app the pressed button names ("Save to Notes"), offered alone when it is here. Never throws.
 */
export async function sendIntent(appId: string, intent: string, data: Record<string, unknown>, choose = false, only?: string, fromItem?: string, place?: SeamPlace, replyTo?: string, everyTime = false, pressed = false, arrive?: "glow", here?: Context, to?: string): Promise<Result> {
  if (replyTo !== undefined && !mayAnswer(appId, replyTo)) return fail("not_found", "No installed app handles this.", "none");
  const name = askingApp(appId), started = document.activeElement;
  let handlers: IntentHandler[];
  try {
    const q = new URLSearchParams({ intent, from: appId, context: "current", ...fileFacts(intent, data) });
    handlers = fitting((await hostFetch<{ handlers: IntentHandler[] }>("GET", `/api/v1/intents?${q}`)).handlers ?? [], data);
  } catch (e) { return fail("internal", explain(e)); }
  if (only) handlers = handlers.filter((h) => h.id === only);
  if (replyTo !== undefined) handlers = handlers.filter((h) => h.appId === replyTo);
  if (intent === SHOW_RECORD) handlers = showsRecord(handlers, to);
  const named = pressed && to ? handlers.filter((h) => h.appId === to) : [];
  if (named.length) handlers = named;
  handlers = await ready(handlers);
  if (!handlers.length) {
    toast(noAppWords(intent, data), { icon: "warn" });
    return fail("not_found", "No installed app handles this.", "none");
  }
  if (!choose && !everyTime) {
    // A link or file only one app can open: there, at once (flow BRW-24; the chooser is for a real choice). So is a shortcut that names
    // its handler when that handler opens a view (Lasso's "Save to Notes" opens Notes' sheet): the person chose it, and the view
    // shows them everything before anything is done. One that names an action still goes through the choice.
    // A record of a made app opens in the app that keeps it, right after a press: it only shows it.
    // And so is any send that only one of Mini's own views takes (`onlyView` says why an action still asks), and an action of Mini's own
    // that only changes things here, right after a press in the sending app (`pressedAction`).
    const direct = opensDirectly(intent, handlers) || (intent === SHOW_RECORD && pressed) || onlyView(handlers) || ((!!only || replyTo !== undefined) && pinnedView(handlers)) || (!only && replyTo === undefined && pressed && pressedAction(handlers)) ? handlers[0] : undefined;
    if (direct) return deliver(appId, intent, data, direct, false, fromItem, place, started, arrive);
    const remembered = rememberedChoice(await readDefaults(), intent, data, handlers);
    if (remembered) return deliver(appId, intent, data, remembered, true, fromItem, place, started, arrive);
  }
  if (queueFull()) return fail("conflict", "Too many requests are waiting for a choice.");
  const away = choose && !only && replyTo === undefined ? wayElsewhere(appId, intent, data, here, ready) : undefined;
  const picked = await askWhich(name, intent, data, handlers, choose, everyTime, away?.start), one = picked[0];
  if (!one) return fail("not_found", "Nothing was chosen.", "cancelled");
  if (away?.chosen()) return away.open(one, started) ? { ok: true, handler: one.id, status: "opened" } : fail("not_found", "Nothing was chosen.", "cancelled");
  const note = (h: IntentHandler, r: Result) => { if (r.ok || r.status === "pending") noteHandler(defaultKey(intent, data), h.id); return r; };
  if (picked.length > 1) return toSeveral(picked, async (h) => note(h, await hand(appId, intent, data, h, fromItem, place)), started);
  return note(one, await deliver(appId, intent, data, one, false, fromItem, place, started, arrive));
}

/** The apps that take `intent` here and can now, for "Send to…" on several things (palette/groupSend.ts). `from`: the one app they are from, left out. */
export async function handlersFor(intent: string, from?: string): Promise<IntentHandler[]> {
  const q = new URLSearchParams({ intent, ...(from ? { from } : {}), context: "current" });
  return ready((await hostFetch<{ handlers: IntentHandler[] }>("GET", `/api/v1/intents?${q}`)).handlers ?? []);
}

/** Ask the person which app, and keep "Always use this" when they turned it on. Several when they picked several, none when they chose none. */
export async function askWhich(from: string, intent: string, data: Record<string, unknown>, handlers: IntentHandler[], choose: boolean, everyTime = false, elsewhere?: () => void, several?: Several): Promise<IntentHandler[]> {
  const key = defaultKey(intent, data), last = (everyTime ? rememberedChoice(await readDefaults(), intent, data, handlers)?.id : undefined) ?? lastHandler(key);
  const choice = await new Promise<Choice | null>((done) => showAsk({ intent, data, from, ...ranked(handlers, last, usedHandlers(key)), last, choose, doing: choiceDoing(intent, data), everyTime, ...(elsewhere ? { elsewhere } : {}), ...(several ? { several } : {}), done }));
  const picked = choice?.handlers ?? [];
  if (choice?.always && picked[0]) await saveDefault(key, picked[0].id);
  return picked;
}

/**
 * Send the person's own words (typed, copied, or selected on a page of Mini's own): no app sent them, and the host delivers only as an
 * installed app, so none is named in its place. Only handlers that open a view are offered, and the shell opens it itself, as it
 * does for "Ask the agent": the person sees everything there before anything is done. A handler that acts at once is left out,
 * since the host decides what it may do from who sends. `from` is what the chooser says ("your clipboard").
 */
export async function sendOwn(from: string, intent: string, data: Record<string, unknown>): Promise<Result> {
  let handlers: IntentHandler[];
  try {
    const q = new URLSearchParams({ intent, context: "current" });
    handlers = fitting((await hostFetch<{ handlers: IntentHandler[] }>("GET", `/api/v1/intents?${q}`)).handlers ?? [], data).filter((h) => h.kind === "view" && !!h.view);
    handlers = await ready(handlers);
  } catch (e) { failToast(e); return fail("internal", explain(e)); }
  if (!handlers.length) {
    toast(`No app here takes ${choiceNoun(intent, data)} yet. Get one in the Library.`, { icon: "warn" });
    return fail("not_found", "No installed app handles this.", "none");
  }
  if (queueFull()) return fail("conflict", "Too many requests are waiting for a choice.");
  const picked = await askWhich(from, intent, data, handlers, true), one = picked[0];
  if (!one) return fail("not_found", "Nothing was chosen.", "cancelled");
  const open = (h: IntentHandler): Result => {
    if (openView({ appId: h.appId, viewId: h.view, params: { intent, data } }) === null) return { ok: false, handler: h.id, status: "error" };
    noteHandler(defaultKey(intent, data), h.id);
    return { ok: true, handler: h.id, status: "opened" };
  };
  if (picked.length > 1) return toSeveral(picked, async (h) => open(h));
  const done = open(one);
  if (done.ok) focusAppView(one.appId);
  return done;
}

/** Handle `intent.send` from a frame. */
export async function onIntentSend(ctx: FrameCtx, msg: { id: string; intent: string; data: Record<string, unknown>; choose: boolean; replyTo?: string; to?: string; place?: SeamPlace; arrive?: "glow" }) {
  // Something is wrong in the app, or should change: Mini asks what, over the app, and tells whoever made it (state/appAsksStore.ts).
  if (msg.intent === "builder.suggest" && canAskAbout(appById.value.get(ctx.appId)) && pressedIn(ctx.itemId)) { openAppAsks(ctx.appId); reply(ctx, msg.id, { ok: true, handler: "core", status: "opened" }); return; }
  reply(ctx, msg.id, await sendIntent(ctx.appId, msg.intent, msg.data, msg.choose, undefined, ctx.itemId, msg.place, msg.replyTo, asksForSite(appById.value.get(ctx.appId), msg.intent, msg.data), pressedIn(ctx.itemId), msg.arrive, ctx.context, msg.to));
}

/**
 * Whether the person has just pressed something in the frame of pane `item`, as the browser itself tells the shell: a press in a frame
 * also counts for the window around it, and the frame that was pressed has the keyboard. Nothing an app says is asked, so an app
 * that sends by itself, or from a pane the person is not in, does not pass for one that was pressed.
 */
export function pressedIn(item: string): boolean {
  const at = document.activeElement;
  return navigator.userActivation?.isActive === true && at instanceof HTMLIFrameElement && at.dataset.item === item;
}

let installed = false;
export function installIntents() {
  if (installed) return;
  installed = true;
  handleCentrally("intent.send", (ctx, msg) => { void onIntentSend(ctx, msg); });
  handleCentrally("links.of", onLinksOf);
  handleCentrally("links.open", (ctx, msg) => onLinkOpen(ctx, msg.handle, pressedIn(ctx.itemId)));
  handleCentrally("open.outside", (ctx, msg) => post(ctx, { type: "open.outside.result", re: msg.id, ok: openOutside(appById.value.get(ctx.appId), msg.url, pressedIn(ctx.itemId)) }));
  wireWentTo(() => labsKnown.peek());
}

/** The chooser itself. Mounted once at the shell's root. */
export function IntentChooser() {
  const a = intentAsk.value;
  // Requests with the same app and action still need separate choices and keyboard focus.
  return a && !a.aside && <IntentDialog key={`${a.sequence}${a.there ? " there" : ""}`} ask={a} />;
}
