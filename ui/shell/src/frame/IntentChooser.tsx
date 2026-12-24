// Intents (CONTRACT § 3.8): `intent.send` from an app frame → the native chooser → delivery → `intent.result`.
//
// The shell lists the handlers installed in the context (GET /api/v1/intents, the sender's own left out and
// handlers whose URL schemes do not fit dropped), shows them in a kit Dialog (so native pages are occluded like
// for any overlay): what is being sent, then icon, app name, handler title; ↑/↓ and ↵, ⌘1–9 picks, typing a name jumps to
// it, Esc cancels. The app sent to last with this intent comes first ("Last used", this device only). A handler that cannot
// take anything yet (Remote with no device paired) is not offered (`usable`). "Always use this" is
// remembered per intent in the core setting `intents.defaults` (a link sent with `open.url` per kind of link: web, mail, file; flow BRW-24,
// changeable in Settings › General); a link only one app can open opens there without asking. A remembered handler is used without asking
// (unless the sender passed `choose: true`), and the toast after it offers "Change". Delivery is the host's
// (POST /api/v1/intents/deliver): an action runs as the sending app, so the receiver's rules apply; a view is
// opened with `params: {intent, data}`. After an action, the notice says where it went and, when the handler said which of its
// views shows what it made (`result`), offers Open. The sender only learns the chosen handler's id, never `open`.
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Dialog, Kbd, Toggle, useScrollEdges } from "@mini/kit";
import type { IntentHandler } from "@mini/types";
import type { SeamPlace } from "@mini/types/seam";
import { api, explain, hostUrl, shellToken } from "../api/client";
import { appById, openView, readSetting, failToast, toast } from "../state/store";
import {
  DEFAULTS_KEY, LAST_KEY, choiceNoun, defaultKey, fitting, intentVerb, lastFirst, linkAddress, needsFacts, opensDirectly, pairedNow, pickIndex, pinnedView, rememberedChoice, sendPreview, summarize, typeAhead,
  usable, withDefault,
} from "../state/intents";
import { recordIntentSeam } from "../state/seamsSession";
import { handleCentrally, post, type FrameCtx } from "./bridge";
import "./intents.css";

interface Ask {
  sequence: number;
  intent: string;
  data: Record<string, unknown>;
  from: { appId: string; name: string };
  handlers: IntentHandler[];
  /** What "Always use this for …" names (`choiceNoun`). */
  noun: string;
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

const local = typeof localStorage === "undefined" ? undefined : localStorage;
/** The handler each intent went to last, on this device (`lastFirst`). Ids only, never what was sent. */
function readLast(): Record<string, string> {
  try { return withDefault(JSON.parse(local?.getItem(LAST_KEY) ?? "{}"), "", null); } catch { return {}; }
}
function keepLast(key: string, handlerId: string) {
  try { local?.setItem(LAST_KEY, JSON.stringify(withDefault(readLast(), key, handlerId))); } catch { /* the order is a convenience */ }
}

/** How long the chooser waits to hear whether a device is paired before it goes on without the handlers that need one. */
const FACTS_WAIT_MS = 1200;
/** `handlers` without those that would only say "not yet". The host is asked only when one of them depends on it. */
async function ready(handlers: IntentHandler[]): Promise<IntentHandler[]> {
  if (!needsFacts(handlers)) return handlers;
  const asked = Promise.all([api.relaySessions().then((r) => r.sessions).catch(() => []), api.relayDevices().then((r) => r.devices).catch(() => [])]);
  const lists = await Promise.race([asked, new Promise<never[]>((done) => setTimeout(() => done([]), FACTS_WAIT_MS))]);
  return usable(handlers, { devicePaired: pairedNow(lists, Date.now()) });
}

/** What the host answers the shell alone: `open` is what opens the thing the action made (CONTRACT § 3.8, `result`). */
type Delivered = Result & { open?: { appId: string; view: string; params: Record<string, unknown> } };

async function deliver(from: string, intent: string, data: Record<string, unknown>, h: IntentHandler, remembered: boolean, fromItem?: string, place?: SeamPlace): Promise<Result> {
  try {
    const r = await hostFetch<Delivered>("POST", "/api/v1/intents/deliver", { from, intent, data, handler: h.id });
    if (r.ok) {
      keepLast(defaultKey(intent, data), h.id);
      // Living seams (labs): the crossing's ends and kinds only, never `data`, and where in the sending app it was made (ids
      // only), so the ledger's "Go to where it came from" leads back there; a no-op with the lab off.
      recordIntentSeam(fromItem ? { app: from, item: fromItem } : { app: from }, h.appId, intent, data, undefined, place);
      const label = h.kind === "view" ? `Opened in ${h.appName}` : `Sent to ${h.appName}`;
      const made = r.open?.appId === h.appId ? r.open : undefined;
      const open = made && { action: "Open", onAction: () => void openView({ appId: made.appId, viewId: made.view, params: made.params, placement: "beside" }) };
      if (remembered) {
        const change = () => void saveDefault(defaultKey(intent, data), null).then(() => toast("Mini will ask next time."));
        toast(`${label}. You chose it for ${choiceNoun(intent, data)}.`, open ? { ...open, second: { label: "Change", run: change } } : { action: "Change", onAction: change });
      } else if (h.kind === "action") toast(`${label}.`, { icon: "check", ...open });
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
 * that app the send was made (`mini.seam.place`, ids only), kept on the seam's log only with the lab on. Never throws.
 */
export async function sendIntent(appId: string, intent: string, data: Record<string, unknown>, choose = false, only?: string, fromItem?: string, place?: SeamPlace): Promise<Result> {
  const name = appById.value.get(appId)?.manifest.name ?? appId;
  let handlers: IntentHandler[];
  try {
    const q = new URLSearchParams({ intent, from: appId, context: "current" });
    handlers = fitting((await hostFetch<{ handlers: IntentHandler[] }>("GET", `/api/v1/intents?${q}`)).handlers ?? [], data);
  } catch (e) { return fail("internal", explain(e)); }
  if (only) handlers = handlers.filter((h) => h.id === only);
  handlers = await ready(handlers);
  if (!handlers.length) {
    toast(`No app here takes ${choiceNoun(intent, data)} yet. Get one in the Library.`, { icon: "warn" });
    return fail("not_found", "No installed app handles this.", "none");
  }
  if (!choose) {
    // A link only one app can open: there, at once (flow BRW-24; the chooser is for a real choice). So is a shortcut that names
    // its handler when that handler opens a view (Lasso's "Save to Notes" opens Notes' sheet): the person chose it, and the view
    // shows them everything before anything is done. One that names an action still goes through the choice.
    const direct = opensDirectly(intent, handlers) || (!!only && pinnedView(handlers)) ? handlers[0] : undefined;
    if (direct) return deliver(appId, intent, data, direct, false, fromItem, place);
    const remembered = rememberedChoice(await readDefaults(), intent, data, handlers);
    if (remembered) return deliver(appId, intent, data, remembered, true, fromItem, place);
  }
  if (queue.length >= MAX_QUEUED) return fail("conflict", "Too many requests are waiting for a choice.");
  const choice = await new Promise<{ handler: IntentHandler; always: boolean } | null>((done) => show({ intent, data, from: { appId, name }, handlers, noun: choiceNoun(intent, data), done }));
  if (!choice) return fail("not_found", "Nothing was chosen.", "cancelled");
  if (choice.always) await saveDefault(defaultKey(intent, data), choice.handler.id);
  return deliver(appId, intent, data, choice.handler, false, fromItem, place);
}

/** Handle `intent.send` from a frame. */
export async function onIntentSend(ctx: FrameCtx, msg: { id: string; intent: string; data: Record<string, unknown>; choose: boolean; place?: SeamPlace }) {
  reply(ctx, msg.id, await sendIntent(ctx.appId, msg.intent, msg.data, msg.choose, undefined, ctx.itemId, msg.place));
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

/** Letters typed closer together than this are one name. */
const TYPING_MS = 800;
/** A pointer that has not moved for this long after the chooser opened is not choosing: the list came up under it. */
const OPENED_MS = 250;

function ChooserDialog({ ask }: { ask: Ask }) {
  const [{ list, last }] = useState(() => lastFirst(ask.handlers, readLast()[defaultKey(ask.intent, ask.data)]));
  const [sel, setSel] = useState(0);
  const [always, setAlways] = useState(false);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const settled = useRef(false);
  const typed = useRef({ text: "", at: 0 });
  const pointer = useRef<{ at: string | null; still: boolean; opened: number }>({ at: null, still: false, opened: performance.now() });
  useScrollEdges(box, list.length);
  const finish = (handler: IntentHandler | null) => {
    if (settled.current) return;
    settled.current = true;
    ask.done(handler ? { handler, always } : null);
    next();
  };
  // Let the previous dialog restore its focus before putting the keyboard on this request.
  useEffect(() => { queueMicrotask(() => rows.current[0]?.focus()); }, []);
  useEffect(() => () => { if (!settled.current) { settled.current = true; ask.done(null); } }, []);
  const move = (i: number) => { const n = list.length; const j = (i + n) % n; pointer.current.still = true; setSel(j); rows.current[j]?.focus(); };
  // Rows that come up or scroll past under a pointer nobody moved are not a choice.
  const hover = (e: MouseEvent, i: number) => {
    const p = pointer.current, here = `${e.screenX},${e.screenY}`;
    const resting = p.at === null ? p.still || (e.isTrusted && performance.now() - p.opened < OPENED_MS) : here === p.at && p.still;
    p.at = here;
    if (resting) { p.still = true; return; }
    p.still = false;
    setSel(i);
  };
  const onKey = (e: KeyboardEvent) => {
    const k = pickIndex(e);
    if (k !== null) { e.preventDefault(); const picked = list[k]; if (picked) finish(picked); return; }
    // Hover previews a choice without moving the focused row. Arrow keys continue from the row the keyboard owns.
    const focused = rows.current.indexOf(e.target as HTMLButtonElement);
    const from = focused < 0 ? sel : focused;
    if (e.key === "ArrowDown") { e.preventDefault(); move(from + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(from - 1); }
    else if (e.key === "Home") { e.preventDefault(); move(0); }
    else if (e.key === "End") { e.preventDefault(); move(list.length - 1); }
    else if ([...e.key].length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const now = performance.now(), t = typed.current;
      const going = now - t.at < TYPING_MS ? t.text : "";
      // A space presses the focused button, except in the middle of a name.
      if (e.key === " " && !going) return;
      e.preventDefault();
      typed.current = { text: going + e.key, at: now };
      const j = typeAhead(list, typed.current.text, from);
      if (j >= 0) move(j);
    }
  };
  const what = sendPreview(ask.intent, ask.data);
  const address = linkAddress(ask.intent, ask.data);
  const mod = isMac ? "⌘" : "Ctrl+";
  return (
    <Dialog title={intentVerb(ask.intent)} sub={<><span class="ic-from">From {ask.from.name}</span><span class="sr-only">. {summarize(ask.intent, ask.data)}</span></>} width={420} onClose={() => finish(null)} label={`${intentVerb(ask.intent)}: choose an app`}>
      <div class="ic" onKeyDown={onKey as any}>
        {what.title && (
          <div class="ic-send">
            <p class="ic-what">{what.title}</p>
            {address && <p class="ic-url">{address}</p>}
            {what.about && <p class="ic-about">{what.about}</p>}
            {what.text && <p class="ic-words" data-lines={what.about ? 1 : 2}>{what.text}</p>}
          </div>
        )}
        <div ref={box} class="ic-list mini-scroll-fade" role="listbox" aria-label="Apps" aria-activedescendant={`ic-${sel}`}>
          {list.map((h, i) => (
            <button key={h.id} id={`ic-${i}`} ref={(el) => { rows.current[i] = el; }} type="button" role="option" aria-selected={i === sel} class={`ic-row${i === sel ? " sel" : ""}`}
              onClick={() => finish(h)} onFocus={() => setSel(i)} onMouseEnter={(e) => hover(e, i)} onMouseMove={(e) => hover(e, i)}>
              <span class="ic-icon"><AppIcon src={`${base()}${h.icon}`} size={18} /></span>
              <span class="ic-text"><span class="ic-title">{h.title}</span><span class="ic-app">{h.appName}</span></span>
              {h.id === last && list.length > 1 && <span class="ic-last">Last used</span>}
              {i < 9 && <Kbd>{`${mod}${i + 1}`}</Kbd>}
            </button>
          ))}
        </div>
        <div class="ic-foot">
          <label class="ic-always"><Toggle on={always} onChange={setAlways} label={`Always use this for ${ask.noun}`} />{`Always use this for ${ask.noun}`}</label>
          <span style={{ flex: 1 }} />
          <Button size="sm" onClick={() => finish(null)}>Cancel</Button>
          <Button size="sm" kind="primary" onClick={() => finish(list[sel] ?? null)}>{ask.intent === "open.url" ? "Open" : "Send"}</Button>
        </div>
      </div>
    </Dialog>
  );
}
