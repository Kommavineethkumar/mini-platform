// Intents (CONTRACT § 3.8): `intent.send` from an app frame → the native chooser → delivery → `intent.result`.
//
// The shell lists the handlers installed in the context (GET /api/v1/intents, the sender's own left out and
// handlers whose URL schemes do not fit dropped), shows them in a kit Dialog (so native pages are occluded like
// for any overlay): icon, app name, handler title; ↑/↓ and ↵, ⌘1–9 picks, Esc cancels. "Always use this" is
// remembered per intent in the core setting `intents.defaults` (a link sent with `open.url` per kind of link: web, mail, file; flow BRW-24,
// changeable in Settings › General; a file sent with `open.file` per kind of file); what only one app can open or show goes there without asking. A remembered handler is used without asking
// (unless the sender passed `choose: true`), and the toast after it offers "Change". Delivery is the host's
// (POST /api/v1/intents/deliver): an action runs as the sending app, so the receiver's rules apply; a view is
// opened with `params: {intent, data}`. The sender only learns the chosen handler's id.
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Dialog, Kbd, Toggle } from "@mini/kit";
import type { IntentHandler } from "@mini/types";
import type { SeamPlace } from "@mini/types/seam";
import { api, explain, hostUrl, shellToken } from "../api/client";
import { appById, readSetting, failToast, toast } from "../state/store";
import { DEFAULTS_KEY, choiceNoun, defaultKey, fileFacts, fitting, intentPress, intentVerb, linkAddress, noAppWords, opensDirectly, pickIndex, pinnedView, rememberedChoice, summarize, withDefault } from "../state/intents";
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

async function deliver(from: string, intent: string, data: Record<string, unknown>, h: IntentHandler, remembered: boolean, fromItem?: string, place?: SeamPlace): Promise<Result> {
  try {
    const r = await hostFetch<Result & { status: string }>("POST", "/api/v1/intents/deliver", { from, intent, data, handler: h.id });
    if (r.ok) {
      // Living seams (labs): the crossing's ends and kinds only, never `data`, and where in the sending app it was made (ids
      // only), so the ledger's "Go to where it came from" leads back there; a no-op with the lab off.
      recordIntentSeam(fromItem ? { app: from, item: fromItem } : { app: from }, h.appId, intent, data, undefined, place);
      const label = h.kind === "view" ? `Opened in ${h.appName}` : `Sent to ${h.appName}`;
      if (remembered) toast(`${label}. You chose it for ${choiceNoun(intent, data)}.`, { action: "Change", onAction: () => void saveDefault(defaultKey(intent, data), null).then(() => toast("Mini will ask next time.")) });
      else if (h.kind === "action") toast(`${label}.`, { icon: "check" });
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
    const q = new URLSearchParams({ intent, from: appId, context: "current", ...fileFacts(intent, data) });
    handlers = fitting((await hostFetch<{ handlers: IntentHandler[] }>("GET", `/api/v1/intents?${q}`)).handlers ?? [], data);
  } catch (e) { return fail("internal", explain(e)); }
  if (only) handlers = handlers.filter((h) => h.id === only);
  if (!handlers.length) {
    toast(noAppWords(intent, data), { icon: "warn" });
    return fail("not_found", "No installed app handles this.", "none");
  }
  if (!choose) {
    // A link or file only one app can open: there, at once (flow BRW-24; the chooser is for a real choice). So is a shortcut that names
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

function ChooserDialog({ ask }: { ask: Ask }) {
  const [sel, setSel] = useState(0);
  const [always, setAlways] = useState(false);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const settled = useRef(false);
  const finish = (handler: IntentHandler | null) => {
    if (settled.current) return;
    settled.current = true;
    ask.done(handler ? { handler, always } : null);
    next();
  };
  // Let the previous dialog restore its focus before putting the keyboard on this request.
  useEffect(() => { queueMicrotask(() => rows.current[0]?.focus()); }, []);
  useEffect(() => () => { if (!settled.current) { settled.current = true; ask.done(null); } }, []);
  const move = (i: number) => { const n = ask.handlers.length; const j = (i + n) % n; setSel(j); rows.current[j]?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    const k = pickIndex(e);
    if (k !== null) { e.preventDefault(); if (ask.handlers[k]) finish(ask.handlers[k]!); return; }
    // Hover previews a choice without moving the focused row. Arrow keys continue from the row the keyboard owns.
    const focused = rows.current.indexOf(e.target as HTMLButtonElement);
    const from = focused < 0 ? sel : focused;
    if (e.key === "ArrowDown") { e.preventDefault(); move(from + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(from - 1); }
    else if (e.key === "Home") { e.preventDefault(); move(0); }
    else if (e.key === "End") { e.preventDefault(); move(ask.handlers.length - 1); }
  };
  const summary = summarize(ask.intent, ask.data);
  const address = linkAddress(ask.intent, ask.data);
  const mod = isMac ? "⌘" : "Ctrl+";
  return (
    <Dialog title={intentVerb(ask.intent)} sub={<><span class="ic-from">From {ask.from.name}</span>{summary && <> · <span class="ic-what">{summary}</span></>}</>} width={420} onClose={() => finish(null)} label={`${intentVerb(ask.intent)}: choose an app`}>
      <div class="ic" onKeyDown={onKey as any}>
        {address && <p class="ic-url">{address}</p>}
        <div class="ic-list" role="listbox" aria-label="Apps" aria-activedescendant={`ic-${sel}`}>
          {ask.handlers.map((h, i) => (
            <button key={h.id} id={`ic-${i}`} ref={(el) => { rows.current[i] = el; }} type="button" role="option" aria-selected={i === sel} class={`ic-row${i === sel ? " sel" : ""}`}
              onClick={() => finish(h)} onFocus={() => setSel(i)} onMouseEnter={() => setSel(i)}>
              <span class="ic-icon"><AppIcon src={`${base()}${h.icon}`} size={18} /></span>
              <span class="ic-text"><span class="ic-title">{h.title}</span><span class="ic-app">{h.appName}</span></span>
              {i < 9 && <Kbd>{`${mod}${i + 1}`}</Kbd>}
            </button>
          ))}
        </div>
        <div class="ic-foot">
          <label class="ic-always"><Toggle on={always} onChange={setAlways} label={`Always use this for ${ask.noun}`} />{`Always use this for ${ask.noun}`}</label>
          <span style={{ flex: 1 }} />
          <Button size="sm" onClick={() => finish(null)}>Cancel</Button>
          <Button size="sm" kind="primary" onClick={() => finish(ask.handlers[sel] ?? null)}>{intentPress(ask.intent)}</Button>
        </div>
      </div>
    </Dialog>
  );
}
