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
// shows what it made (`result`). The sender only learns the chosen handler's id, never `open`. An app that cannot take anything
// yet (Remote with no phone paired) is not offered (`usable`).
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Dialog, Icon, Kbd, Toggle } from "@mini/kit";
import type { IntentHandler } from "@mini/types";
import type { SeamPlace } from "@mini/types/seam";
import { api, explain, hostUrl, shellToken } from "../api/client";
import { askingApp } from "../state/askWords";
import { appById, contexts, openView, readSetting, failToast, toast } from "../state/store";
import { DEFAULTS_KEY, asksForSite, choiceDoing, choiceNoun, copyable, defaultKey, fileFacts, filterHandlers, fitting, intentPress, intentVerb, lastFirst, linkAddress, linkKind, noAppWords, needsFacts, onlyView, opensDirectly, pickIndex, pinnedView, rememberedChoice, sentPreview, summarize, usable, withDefault, mayAnswer, noteHanded } from "../state/intents";
import { lastHandler, noteHandler } from "../state/intentLast";
import { recordIntentSeam } from "../state/seamsSession";
import { handleCentrally, post, type FrameCtx } from "./bridge";
import { focusAppView } from "./focusReturn";
import "./intents.css";

interface Ask {
  sequence: number;
  intent: string;
  data: Record<string, unknown>;
  /** Where it comes from, as the chooser says it ("From Notes"). */
  from: string;
  handlers: IntentHandler[];
  /** The handler used last for this kind of thing, when it is still here: it leads, and says so. */
  last?: string;
  /** What "Always use this for …" names (`choiceDoing`). */
  doing: string;
  /** Mini asks every time for this one, so there is no "Always use this" to turn on. */
  everyTime?: boolean;
  done: (choice: { handler: IntentHandler; always: boolean } | null) => void;
}

/** The chooser on screen (one at a time; later sends wait their turn). */
export const intentAsk = signal<Ask | null>(null);
const queue: Ask[] = [];
const MAX_QUEUED = 4;
let askSequence = 0;

const base = () => hostUrl().replace(/\/$/, "");
async function hostFetch<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${base()}${path}`, {
    method, headers: { Authorization: `Bearer ${shellToken()}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j?.error?.message ?? `HTTP ${r.status}`), { code: j?.error?.code ?? "internal" });
  return j as T;
}

function show(a: Omit<Ask, "sequence">) {
  const request = { ...a, sequence: ++askSequence };
  if (!intentAsk.value) intentAsk.value = request;
  else queue.push(request);
}
function next() { intentAsk.value = queue.shift() ?? null; }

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

/** How long the chooser waits to hear whether a phone is paired before it goes on without the handlers that need one. */
const FACTS_WAIT_MS = 1200;
/** `handlers` without those that would only say "not yet". The host is asked only when one of them depends on it. */
async function ready(handlers: IntentHandler[]): Promise<IntentHandler[]> {
  if (!needsFacts(handlers)) return handlers;
  const asked = hostFetch<{ devices?: unknown[] }>("GET", "/api/v1/remote/pairing").then((r) => !!r.devices?.length, () => false);
  return usable(handlers, { phonePaired: await Promise.race([asked, new Promise<boolean>((done) => setTimeout(() => done(false), FACTS_WAIT_MS))]) });
}

/** What the host answers the shell alone: `open` is what opens the thing the action made (CONTRACT § 3.8, `result`). */
type Delivered = Result & { open?: { appId: string; view: string; params: Record<string, unknown> } };

async function deliver(from: string, intent: string, data: Record<string, unknown>, h: IntentHandler, remembered: boolean, fromItem?: string, place?: SeamPlace): Promise<Result> {
  try {
    const r = await hostFetch<Delivered>("POST", "/api/v1/intents/deliver", { from, intent, data, handler: h.id });
    if (r.ok) {
      noteHanded(h.appId, from);
      // Living seams (labs): the crossing's ends and kinds only, never `data`, and where in the sending app it was made (ids
      // only), so the ledger's "Go to where it came from" leads back there; a no-op with the lab off.
      recordIntentSeam(fromItem ? { app: from, item: fromItem } : { app: from }, h.appId, intent, data, undefined, place);
      if (h.kind === "view") focusAppView(h.appId);
      const label = h.kind === "view" ? `Opened in ${h.appName}` : `Sent to ${h.appName}`;
      const made = r.open?.appId === h.appId ? r.open : undefined;
      const open = made && { action: "Open", onAction: () => void openView({ appId: made.appId, viewId: made.view, params: made.params, placement: "beside" }) };
      if (remembered) {
        const change = () => void saveDefault(defaultKey(intent, data), null).then(() => toast("Mini will ask next time."));
        toast(`${label}. You chose it for ${choiceDoing(intent, data)}.`, open ? { ...open, second: { label: "Change", run: change } } : { action: "Change", onAction: change });
      } else if (h.kind === "action") {
        const context = contexts.peek()?.active;
        void import("./palette/sentMade").then((m) => m.sayMade(h, r.output, context, made)).catch(() => toast(`${label}.`, { icon: "check", ...open }));
      }
    } else if (r.status === "pending") toast(`${h.appName} is waiting for your approval in Requests.`, { icon: "warn" });
    else toast(r.error?.message ?? `${h.appName} could not take it.`, { icon: "warn" });
    return { ok: r.ok, handler: h.id, status: r.status, ...(r.output !== undefined ? { output: r.output } : {}), ...(r.error ? { error: r.error } : {}) };
  } catch (e) {
    failToast(e);
    return { ok: false, handler: h.id, status: "error", error: { code: (e as { code?: string }).code ?? "internal", message: explain(e) } };
  }
}

/**
 * Send `intent` as app `appId`: the handlers that fit, a remembered choice, else the chooser. `only` limits it to one handler (a Lasso
 * shortcut that names one). `fromItem` is the sending pane's layout item, when known (the Living seams log), and `place` where in
 * that app the send was made (`mini.seam.place`, ids only), kept on the seam's log only with the lab on. `thing`: what kind of found
 * thing it is ("note", "task"), so the app used last for that kind leads. `replyTo` limits it to one
 * app, which must have handed `appId` something in this window (`mayAnswer`). `everyTime`: ask whatever
 * was remembered, and remember nothing. Never throws.
 */
export async function sendIntent(appId: string, intent: string, data: Record<string, unknown>, choose = false, only?: string, fromItem?: string, place?: SeamPlace, replyTo?: string, everyTime = false, thing?: string): Promise<Result> {
  if (replyTo !== undefined && !mayAnswer(appId, replyTo)) return fail("not_found", "No installed app handles this.", "none");
  const name = askingApp(appId);
  let handlers: IntentHandler[];
  try {
    const q = new URLSearchParams({ intent, from: appId, context: "current", ...fileFacts(intent, data) });
    handlers = fitting((await hostFetch<{ handlers: IntentHandler[] }>("GET", `/api/v1/intents?${q}`)).handlers ?? [], data);
  } catch (e) { return fail("internal", explain(e)); }
  if (only) handlers = handlers.filter((h) => h.id === only);
  if (replyTo !== undefined) handlers = handlers.filter((h) => h.appId === replyTo);
  handlers = await ready(handlers);
  if (!handlers.length) {
    toast(noAppWords(intent, data), { icon: "warn" });
    return fail("not_found", "No installed app handles this.", "none");
  }
  if (!choose && !everyTime) {
    // A link or file only one app can open: there, at once (flow BRW-24; the chooser is for a real choice). So is a shortcut that names
    // its handler when that handler opens a view (Lasso's "Save to Notes" opens Notes' sheet): the person chose it, and the view
    // shows them everything before anything is done. One that names an action still goes through the choice.
    // And so is any send that only one of Mini's own views takes (`onlyView` says why an action still asks).
    const direct = opensDirectly(intent, handlers) || onlyView(handlers) || ((!!only || replyTo !== undefined) && pinnedView(handlers)) ? handlers[0] : undefined;
    if (direct) return deliver(appId, intent, data, direct, false, fromItem, place);
    const remembered = rememberedChoice(await readDefaults(), intent, data, handlers);
    if (remembered) return deliver(appId, intent, data, remembered, true, fromItem, place);
  }
  if (queue.length >= MAX_QUEUED) return fail("conflict", "Too many requests are waiting for a choice.");
  const handler = await askWhich(name, intent, data, handlers, thing, everyTime);
  if (!handler) return fail("not_found", "Nothing was chosen.", "cancelled");
  const r = await deliver(appId, intent, data, handler, false, fromItem, place);
  if (r.ok || r.status === "pending") remember(intent, data, handler.id, thing);
  return r;
}

/** The app used last, by the kind of thing when it is known ("share.text/note") and by the intent alone for every other sender. */
const thingKey = (intent: string, data: Record<string, unknown>, thing: string) => `${defaultKey(intent, data)}/${thing}`;
function remember(intent: string, data: Record<string, unknown>, handlerId: string, thing?: string) {
  if (thing) noteHandler(thingKey(intent, data, thing), handlerId);
  noteHandler(defaultKey(intent, data), handlerId);
}

/** Ask the person which app, and keep "Always use this" when they turned it on. Null when they chose none. */
async function askWhich(from: string, intent: string, data: Record<string, unknown>, handlers: IntentHandler[], thing?: string, everyTime = false): Promise<IntentHandler | null> {
  const ofThing = thing ? lastHandler(thingKey(intent, data, thing)) : undefined;
  const last = handlers.some((h) => h.id === ofThing) ? ofThing :(everyTime ? rememberedChoice(await readDefaults(), intent, data, handlers)?.id : undefined) ?? lastHandler(defaultKey(intent, data));
  const choice = await new Promise<{ handler: IntentHandler; always: boolean } | null>((done) =>
    show({ intent, data, from, handlers: lastFirst(handlers, last), last, doing: choiceDoing(intent, data), everyTime, done }));
  if (choice?.always) await saveDefault(defaultKey(intent, data), choice.handler.id);
  return choice?.handler ?? null;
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
  if (queue.length >= MAX_QUEUED) return fail("conflict", "Too many requests are waiting for a choice.");
  const h = await askWhich(from, intent, data, handlers);
  if (!h) return fail("not_found", "Nothing was chosen.", "cancelled");
  if (openView({ appId: h.appId, viewId: h.view, params: { intent, data } }) === null) return { ok: false, handler: h.id, status: "error" };
  remember(intent, data, h.id);
  return { ok: true, handler: h.id, status: "opened" };
}

/** Handle `intent.send` from a frame. */
export async function onIntentSend(ctx: FrameCtx, msg: { id: string; intent: string; data: Record<string, unknown>; choose: boolean; replyTo?: string; place?: SeamPlace }) {
  reply(ctx, msg.id, await sendIntent(ctx.appId, msg.intent, msg.data, msg.choose, undefined, ctx.itemId, msg.place, msg.replyTo, asksForSite(appById.value.get(ctx.appId), msg.intent, msg.data)));
}

let installed = false;
export function installIntents() {
  if (installed) return;
  installed = true;
  handleCentrally("intent.send", (ctx, msg) => { void onIntentSend(ctx, msg); });
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** The chooser itself. Mounted once at the shell's root. */
export function IntentChooser() {
  const a = intentAsk.value;
  if (!a) return null;
  // Requests with the same app and action still need separate choices and keyboard focus.
  return <ChooserDialog key={a.sequence} ask={a} />;
}

/** With more apps than this the field that finds one is in sight from the start; with fewer it shows once something is typed. */
const FIND_ROWS = 5;

/** The keyboard stays in one field (a combobox); the row Return would pick is told by `aria-activedescendant`, so the list is no Tab stop of its own. */
function ChooserDialog({ ask }: { ask: Ask }) {
  const [sel, setSel] = useState(0);
  const [q, setQ] = useState("");
  const [always, setAlways] = useState(false);
  const find = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const settled = useRef(false);
  const finish = (handler: IntentHandler | null) => {
    if (settled.current) return;
    settled.current = true;
    ask.done(handler ? { handler, always } : null);
    next();
  };
  // Let the previous dialog restore its focus before putting the keyboard on this request.
  useEffect(() => { queueMicrotask(() => find.current?.focus()); }, []);
  useEffect(() => () => { if (!settled.current) { settled.current = true; ask.done(null); } }, []);
  const shown = filterHandlers(ask.handlers, q);
  const at = Math.min(sel, shown.length - 1);
  const cur = shown[at];
  const search = (text: string) => { setQ(text); setSel(0); };
  const move = (i: number) => {
    find.current?.focus();
    const n = shown.length;
    if (!n) return;
    const j = (i + n) % n;
    setSel(j);
    list.current?.querySelectorAll('[role="option"]')[j]?.scrollIntoView?.({ block: "nearest" });
  };
  const copy = copyable(ask.intent, ask.data);
  const copyInstead = () => {
    if (!copy) return;
    void navigator.clipboard.writeText(copy.text).then(
      () => { toast(`Copied the ${copy.what}.`, { icon: "copy" }); finish(null); },
      () => toast(`Mini could not copy the ${copy.what}.`, { icon: "warn" }),
    );
  };
  const onKey = (e: KeyboardEvent) => {
    // An input method is choosing text with this press.
    if (e.isComposing || e.keyCode === 229) return;
    const k = pickIndex(e);
    // Not the shell's own key for one, two or three panes as well.
    if (k !== null) { e.preventDefault(); e.stopPropagation(); const picked = shown[k]; if (picked) finish(picked); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); move(at + 1); return; }
    if (e.key === "ArrowUp") { e.preventDefault(); move(at - 1); return; }
    if (e.target !== find.current) return;
    if (e.key === "Enter") { e.preventDefault(); if (cur && !e.repeat) finish(cur); }
    else if (e.key === "Escape" && q) { e.preventDefault(); e.stopPropagation(); search(""); }
    // With nothing typed there is no text to move or copy in: Home and End go through the list, and copy takes what is being sent.
    else if (!q && e.key === "Home") { e.preventDefault(); move(0); }
    else if (!q && e.key === "End") { e.preventDefault(); move(shown.length - 1); }
    else if (!q && e.key === " ") e.preventDefault();
    else if (!q && copy && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "c" && !window.getSelection?.()?.toString()) { e.preventDefault(); copyInstead(); }
  };
  const link = ask.intent === "open.url" || ask.intent === "share.url";
  const site = link ? summarize(ask.intent, { url: ask.data.url }) : "";
  const sent = sentPreview(ask.intent, ask.data);
  // A link about to be opened is shown whole, so what an app put into it can be read; any other send shows the start of it.
  const whole = linkAddress(ask.intent, ask.data);
  const quiet = !q && ask.handlers.length <= FIND_ROWS;
  const mod = isMac ? "⌘" : "Ctrl+";
  return (
    <Dialog title={intentVerb(ask.intent)} sub={<><span class="ic-from">From {ask.from}</span>{site && (linkKind(ask.data.url) !== null) && <> · <span class="ic-what">{site}</span></>}</>} width={420}
      onClose={() => finish(null)} canEscape={() => !find.current?.value || document.activeElement !== find.current} label={`${intentVerb(ask.intent)}: choose an app`}>
      <div class="ic" onKeyDown={onKey as any}>
        {(sent.title || sent.address || sent.lines || copy) && (
          <div class="ic-sent">
            <div class="ic-sent-text" id="ic-sent">
              {sent.title && <div class="ic-sent-title">{sent.title}</div>}
              {sent.address && <p class={whole ? "ic-url" : "ic-url short"} title={whole ? undefined : sent.address}>{whole ?? sent.address}</p>}
              {sent.lines && <p class="ic-sent-lines">{sent.lines}</p>}
              {sent.also && <div class="ic-sent-also">{sent.also}</div>}
            </div>
            {copy && <Button size="sm" kind="ghost" icon="copy" onClick={copyInstead}>Copy instead</Button>}
          </div>
        )}
        <div class={`ic-find${quiet ? " quiet" : ""}`}>
          <Icon name="search" size={13} color="var(--muted)" />
          {/* With few apps no keyboard comes up on a touch screen until the field is in sight. */}
          <input ref={find} autofocus value={q} placeholder="Find an app" autocomplete="off" spellcheck={false} inputMode={quiet ? "none" : "search"}
            role="combobox" aria-label="Find an app" aria-expanded="true" aria-controls="ic-list" aria-autocomplete="list" aria-activedescendant={cur ? `ic-${at}` : undefined} aria-describedby="ic-sent"
            onInput={(e) => search(e.currentTarget.value)} />
        </div>
        <div class="ic-list" id="ic-list" ref={list} role="listbox" aria-label="Apps">
          {shown.map((h, i) => (
            <button key={h.id} id={`ic-${i}`} type="button" role="option" aria-selected={i === at} tabIndex={-1} class={`ic-row${i === at ? " sel" : ""}`}
              onMouseDown={(e) => e.preventDefault()} onClick={() => finish(h)}>
              <span class="ic-icon"><AppIcon src={`${base()}${h.icon}`} size={18} /></span>
              <span class="ic-text"><span class="ic-title">{h.title}</span><span class="ic-app">{h.id === ask.last && ask.handlers.length > 1 ? `${h.appName} · Used last` : h.appName}</span></span>
              {i < 9 && <Kbd>{`${mod}${i + 1}`}</Kbd>}
            </button>
          ))}
        </div>
        <div class="ic-none" role="status">{shown.length ? "" : `No app here matches “${q.trim()}”.`}</div>
        <div class="ic-foot">
          {!ask.everyTime && <label class="ic-always"><Toggle on={always} onChange={setAlways} label={`Always use this for ${ask.doing}`} />{`Always use this for ${ask.doing}`}</label>}
          <span style={{ flex: 1 }} />
          <Button size="sm" onClick={() => finish(null)}>Cancel</Button>
          <Button size="sm" kind="primary" disabled={!cur} onClick={() => { if (cur) finish(cur); }}>{intentPress(ask.intent)}</Button>
        </div>
      </div>
    </Dialog>
  );
}
