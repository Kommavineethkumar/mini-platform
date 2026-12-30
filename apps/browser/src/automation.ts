// Ref-based page automation for agents: browser.snapshot / click (ref) / fill / press / select / hover / scroll / wait_for /
// console / network, written against the `host.webview` ops of CONTRACT § 3.1.1 (`snapshot`, `input`, `console`, `network`,
// `overlay`). The shared rules live in agentGuard.ts; this file is what each action does with them:
//
//   1. refuse before any op when the person took over, paused or pressed Stop (and for a personal tab, ask once per run);
//   2. find the page and check that its engine reports the feature (`features.automation`);
//   3. show where the agent is about to act (overlay), then act with trusted input where the engine has it;
//   4. on `stale_ref`, take a fresh snapshot, find the same element again by role and name, and retry once.
//
// Results that carry page content are marked untrusted and scanned for injection (core/injection.ts).
import { MiniApiError } from "@mini/sdk";
import { clipText, centerOf, describeNode, indexSnapshot, outlineOf, refByLabel, remapRef, reportsUnsupported, scrollDelta, sensitiveField, textOfNodes, waitSeconds, type Automation, type RefIndex, type SnapNode, type Snapshot } from "./core/automation";
import { fillFormPlan, FILL_FORM_MAX } from "./core/fillForm";
import { scanAll, untrustedEnvelope, wrapUntrusted } from "./core/injection";
import { hasTextScript, viewportScript } from "./core/scripts";
import type { Tab } from "./core/types";
import { hostOf } from "./core/url";
import { failAgentStep, setAgentStep } from "./live";
import { forgetAgentSteps, noteAgentStepEnd, noteAgentStepStart } from "./askDialog";
import { takeNotes } from "./agentNotes";
import { automationOf } from "./engines/registry";
import { actionDone, forgetOverlay, holdGrab, pointAt } from "./overlay";
import { assertMayChange } from "./agentReadPages";
import { assertNotBlocked, BlockedByDialog, callOf, ensureLive, assertNotStopped, assertStillAllowed, mustBeDriving, pickTab, type TabInput } from "./agentGuard";
import { readWhole } from "./hidePartsLab";
import { engineOfTab, evalIn, onPageClosed, pages, settled, waitNextLoad, webviewIdOf } from "./pages";
import { tabs } from "./state";
import { wv, type InputArgs, type Performed } from "./webview";

/** Timings the tests shorten; real values are for a person watching. */
export const tuning = { overlayLeadMs: 220, graceMs: 600, pollMinMs: 50, pollMs: 400, quietMs: 800, labelWaitMs: 5_000 };

// ---------------------------------------------------------------- the target of an action

interface Target { tab: Tab; wvId: string; features: Automation | undefined }

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Wait `ms`, or less when the tab's page record changes (a load starts or ends, the URL, title or progress moves) or
 *  `dom` reports a change inside the page. */
function nap(tabId: string, ms: number, dom?: DomSignal): Promise<void> {
  return new Promise((resolve) => {
    const before = pages.value[tabId];
    let unsubscribe: (() => void) | undefined;
    let over = false;
    const done = () => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      unsubscribe?.();
      if (dom) dom.wake = undefined;
      resolve();
    };
    const timer = setTimeout(done, ms);
    unsubscribe = pages.subscribe((all) => { if (all[tabId] !== before) done(); });
    if (dom) {
      if (dom.changed) done();
      else dom.wake = done;
    }
    if (over) unsubscribe();
  });
}

/** A page's DOM-change signal for one wait: `changed` since the last check, and the nap to end when it comes. */
interface DomSignal { changed: boolean; wake?: () => void; stop: () => void }

/** Arm the page's DOM-change notices (`watch`, CONTRACT § 3.1.1) while a wait is pending; `stop` disarms them so an idle
 *  page pays nothing. An engine without them simply never wakes the wait (the backoff checks still run). A navigation
 *  takes the page's observer with the document, so a load starting or ending arms the document there is then. */
function watchDom(tabId: string, wvId: string, deadline: number): DomSignal {
  let stopped = false;
  let loading = pages.value[tabId]?.loading;
  // Best effort both ways: no notices (an older host, a page that is gone) only means the backoff checks do the work.
  const send = (ms: number) => {
    try { void wv.watch(wvId, ms).catch(() => {}); } catch { /* no DOM notices here */ }
  };
  const arm = () => send(Math.max(1, deadline - Date.now()));
  const s: DomSignal = {
    changed: false,
    stop: () => {
      if (stopped) return;
      stopped = true;
      off();
      unsubscribe();
      send(0);
    },
  };
  const off = wv.onEvent((e) => {
    if (e.id !== wvId || e.event !== "domChanged") return;
    s.changed = true;
    s.wake?.();
  });
  const unsubscribe = pages.subscribe((all) => {
    const now = all[tabId]?.loading;
    if (stopped || now === loading) return;
    loading = now;
    arm();
  });
  arm();
  return s;
}
const codeOf = (e: unknown) => {
  const error = e as { code?: unknown; detail?: { code?: unknown; reason?: unknown } } | null;
  return [error?.code, error?.detail?.code, error?.detail?.reason].includes("stale_ref") ? "stale_ref" : String(error?.code ?? "");
};

/** An op's error as a sentence the agent can act on, with a code from the contract's list. */
function agentError(e: unknown, what: string): never {
  const msg = (e as Error | null)?.message?.trim() ?? "";
  switch (codeOf(e)) {
    case "unsupported": throw new MiniApiError("unsupported_role", `${what} isn't available in this browser engine.${msg ? ` ${msg}` : ""} Use another approach, or ask the person to do this step.`);
    case "bad_args": throw new MiniApiError("invalid_input", `${what}: ${msg || "the page didn't accept that."}`);
    case "timeout": throw new MiniApiError("timeout", `${what} took too long.${msg ? ` ${msg}` : ""}`);
    case "not_found": throw new MiniApiError("not_found", `${what}: that element is not in the latest snapshot. Call browser.snapshot.v1 and use a ref from it.`);
    case "stale_ref": throw staleError();
  }
  if (e instanceof MiniApiError) throw e;
  throw new MiniApiError("internal", `${what} failed${msg ? `: ${msg}` : "."}`);
}
const staleError = () => new MiniApiError("conflict", "The page changed since the last snapshot, so that ref no longer points at anything. Call browser.snapshot.v1 for a fresh one and use a ref from it.", 0, { reason: "stale_ref" });

/** `prepare` for what could change the page (a click, a key, text): also refused on a page agents can only read. */
async function prepareChange(input: TabInput | undefined, what: string, feature?: keyof Automation): Promise<Target> {
  const t = await prepare(input, what, feature);
  await assertMayChange(t.tab);
  return t;
}

/** Steps 1 and 2: may the agent act, on which page, can this engine do it. */
async function prepare(input: TabInput | undefined, what: string, feature?: keyof Automation): Promise<Target> {
  await assertNotStopped(input);
  const tab = await pickTab(input);
  mustBeDriving(tab);
  assertNotBlocked(tab);
  await ensureLive(tab);
  const wvId = webviewIdOf(tab.id);
  const current = tabNow(tab);
  if (!wvId) {
    const why = !/^https?:/i.test(current.url) ? "This tab shows one of Mini's own pages, which has nothing to automate." : "Page automation needs the page open in the Mini desktop app.";
    throw new MiniApiError("unsupported_role", why);
  }
  const features = automationOf(engineOfTab(tab.id));
  if (feature && reportsUnsupported(features, feature)) throw new MiniApiError("unsupported_role", `${what} isn't available in this page's browser engine (it reports no ${feature} support). Use another approach, or ask the person to do this step.`);
  return { tab: current, wvId, features };
}
const tabNow = (t: Tab): Tab => tabs.value.tabs.find((x) => x.id === t.id) ?? t;

// ---------------------------------------------------------------- refs

const refs = new Map<string, RefIndex>();
const MAX_CACHED = 24;

function validSnapshot(s: unknown): Snapshot {
  const o = s as Partial<Snapshot> | null;
  if (!o || !Array.isArray(o.nodes)) throw new MiniApiError("upstream_error", "The browser engine returned a snapshot Mini could not read.");
  return {
    url: String(o.url ?? ""), title: String(o.title ?? ""), documentId: String(o.documentId ?? ""),
    frames: Array.isArray(o.frames) ? o.frames : [], nodes: o.nodes.filter((n): n is SnapNode => !!n && typeof n.ref === "string"), truncated: !!o.truncated,
  };
}

async function takeSnapshot(t: Target, a: { maxNodes?: number; includeHidden?: boolean; frameId?: string } = {}): Promise<Snapshot> {
  let raw: Snapshot;
  try { raw = await readWhole(t.tab.id, () => wv.snapshot(t.wvId, { ...(a.frameId ? { frameId: a.frameId } : {}), ...(a.maxNodes ? { maxNodes: a.maxNodes } : {}), ...(a.includeHidden ? { includeHidden: true } : {}), bounds: true })); }
  catch (e) { agentError(e, "Taking a snapshot"); }
  const s = validSnapshot(raw);
  // Only whole-page snapshots replace the cache; a frame's refs are added to it.
  const prev = a.frameId ? refs.get(t.tab.id) : undefined;
  const idx = indexSnapshot(prev ? { ...s, nodes: [...prev.nodes, ...s.nodes] } : s);
  refs.set(t.tab.id, idx);
  if (refs.size > MAX_CACHED) for (const k of refs.keys()) { if (refs.size <= MAX_CACHED) break; if (k !== t.tab.id) refs.delete(k); }
  return s;
}

/** Run an op on a ref; if the page changed under it, snapshot again, find the same element and try once more. */
async function withRef<T>(t: Target, ref: string, what: string, op: (ref: string) => Promise<T>): Promise<{ value: T; ref: string; remapped?: { from: string; to: string } }> {
  try { return { value: await op(ref), ref }; }
  catch (e) {
    if (codeOf(e) !== "stale_ref") agentError(e, what);
    const before = refs.get(t.tab.id);
    const fresh = await takeSnapshot(t);
    const next = remapRef(before, ref, fresh.nodes);
    if (!next) throw staleError();
    try { return { value: await op(next), ref: next, remapped: { from: ref, to: next } }; }
    catch (e2) { agentError(e2, what); }
  }
}

const nodeOf = (t: Target, ref: string): SnapNode | undefined => refs.get(t.tab.id)?.byRef.get(ref);

function needRef(v: unknown, name = "ref"): string {
  if (typeof v !== "string" || !v.trim() || v.length > 120) throw new MiniApiError("invalid_input", `${name} must be a ref from browser.snapshot.v1, for example "e12".`);
  return v.trim();
}

/** What a step acts on: a ref from the latest snapshot, or for a saved step the part's own name (`label`, and its `role`). */
export interface Named { ref?: string; label?: string; role?: string }
function checkTarget(input: Named | undefined): void {
  if (input?.ref !== undefined || input?.label === undefined) { needRef(input?.ref); return; }
  if (typeof input.label !== "string" || !input.label.trim() || input.label.length > 200) throw new MiniApiError("invalid_input", "label must be the name of the element, as browser.snapshot.v1 gives it.");
  if (input.role !== undefined && (typeof input.role !== "string" || input.role.length > 40)) throw new MiniApiError("invalid_input", "role must be a role from browser.snapshot.v1, for example \"button\".");
}
/** The ref to act on. A label is looked up in a fresh snapshot, waiting a little for a page that is still drawing. */
async function targetRef(t: Target, input: TabInput & Named): Promise<string> {
  if (input.ref !== undefined) return needRef(input.ref);
  const label = (input.label ?? "").trim(), until = Date.now() + tuning.labelWaitMs;
  for (;;) {
    const hit = refByLabel((await takeSnapshot(t)).nodes, label, input.role);
    if ("ref" in hit) return hit.ref;
    if (hit.found > 1) throw new MiniApiError("conflict", `The page has ${hit.found} elements called "${clipText(label, 80)}", so it is not clear which one is meant. Take browser.snapshot.v1 and give a ref.`);
    if (Date.now() >= until) throw new MiniApiError("not_found", `Nothing on the page is called "${clipText(label, 80)}". The site may have changed, or be asking you to sign in.`);
    await sleep(Math.min(250, tuning.labelWaitMs));
    await assertNotStopped(input);
  }
}

/** Step 3: label the target on the page, then let a moment pass so the person sees it before it happens. */
async function announce(t: Target, ref: string | undefined, verb: string) {
  const node = ref ? nodeOf(t, ref) : undefined;
  const text = node ? `${verb} ${describeNode(node)}` : ref ? `${verb} element ${ref}` : verb;
  setAgentStep(t.tab.id, text);
  // Labs, Ask from where it asked: a dialog this step opens says which control the agent used (askDialog.ts). Shown only.
  noteAgentStepStart(t.tab, verb, node);
  const visibleToPerson = pages.value[t.tab.id] && !pages.value[t.tab.id].loading;
  await pointAt(t.wvId, { ref, label: node ? `${verb}: ${node.name || node.role}` : verb, cursor: centerOf(node?.bounds), box: node?.bounds, ...(t.tab.agent ? {} : { own: true }) });
  if (tuning.overlayLeadMs > 0 && visibleToPerson) await sleep(tuning.overlayLeadMs);
  return node;
}

const withNotes = <T extends object>(t: Target, out: T): T & { notes?: string[] } => {
  const notes = takeNotes(t.tab.id);
  return notes.length ? { ...out, notes } : out;
};

/** The step failed: say so in the control bar, then pass the error on. */
async function step<T>(t: Target | undefined, fn: () => Promise<T>): Promise<T> {
  // Visible hands (Labs): the person's press target on the cursor is down while the agent acts, and back up after.
  await holdGrab(t?.wvId);
  try { return await fn(); }
  catch (e) { if (t) failAgentStep(t.tab.id, (e as Error).message); throw e; }
  finally { void actionDone(t?.wvId); if (t) noteAgentStepEnd(t.tab.id); }
}

// ---------------------------------------------------------------- shared output pieces

const sourceOf = (url: string, fallback: string) => hostOf(url) || fallback;
const pageIdentity = (t: Target) => { const x = tabNow(t.tab); return { tabId: x.id, url: x.url, title: x.title }; };

// ---------------------------------------------------------------- browser.snapshot.v1

export async function snapshotAction(input: TabInput & { frameId?: string; maxNodes?: number; includeHidden?: boolean }) {
  const t = await prepare(input, "Taking a snapshot", "snapshot");
  return step(t, async () => {
    setAgentStep(t.tab.id, "Reading the page");
    const maxNodes = typeof input?.maxNodes === "number" ? Math.min(10000, Math.max(1, Math.floor(input.maxNodes))) : undefined;
    const s = await takeSnapshot(t, { maxNodes, includeHidden: input?.includeHidden === true, frameId: typeof input?.frameId === "string" ? input.frameId : undefined });
    const injection = scanAll([s.title, textOfNodes(s.nodes)]);
    const source = sourceOf(s.url, "the page");
    const o = outlineOf(s.nodes);
    return withNotes(t, {
      tabId: t.tab.id, url: s.url, title: s.title, documentId: s.documentId, frames: s.frames.map((f) => ({ frameId: f.frameId, ...(f.parentId ? { parentId: f.parentId } : {}), url: f.url, crossOrigin: f.crossOrigin })),
      nodeCount: s.nodes.length, shownNodes: o.shown, truncated: s.truncated || o.truncated,
      outline: wrapUntrusted(source, o.text || "(the page shows nothing the agent can use yet)", injection),
      injection, untrusted: untrustedEnvelope(source, ["title", "outline"], injection),
    });
  });
}

// ---------------------------------------------------------------- click / fill / press / select / hover / scroll

type Acted = Performed;

/**
 * Pending-outcome contract (CONTRACT § 3.1.1 `input`, `settled`). When the engine reports `settled: false` the
 * action was issued but a dialog stopped the engine waiting for it: it may still finish (or fail) once the dialog
 * is answered. Every action result then carries `settled: false` and `outcome: "unknown"` plus `pending` saying
 * what to do; otherwise `settled: true` and `outcome: "done"`. Callers must not treat an unknown outcome as done,
 * and must not retry it before answering the dialog and checking the page (snapshot) — a retry can apply it twice.
 */
/** True when the engine says the action may still be running in the page. */
const unsettled = (r: { settled?: boolean } | undefined | null): boolean => r?.settled === false;
export const PENDING_NOTE = "The action was started but the page opened a dialog before it finished, so whether it took effect is unknown. Do not retry it: answer the dialog first, then take browser.snapshot.v1 and check whether it happened.";
function outcome(...vals: (Acted | undefined)[]) {
  return vals.some(unsettled)
    ? { settled: false as const, outcome: "unknown" as const, pending: PENDING_NOTE }
    : { settled: true as const, outcome: "done" as const };
}

/** Perform one `input` on a ref and report it. */
async function actOnRef(t: Target, ref: string, what: string, verb: string, make: (ref: string) => InputArgs) {
  await announce(t, ref, verb);
  const r = await withRef<Acted>(t, ref, what, (rf) => wv.perform(t.wvId, make(rf)));
  return { ...r, node: nodeOf(t, r.ref) ?? nodeOf(t, ref) };
}
const trace = (r: { value: Acted; remapped?: { from: string; to: string } }, ...more: (Acted | undefined)[]) => ({ trusted: !!r.value?.trusted, ...(r.remapped ? { remapped: r.remapped } : {}), ...outcome(r.value, ...more) });

export async function clickByRef(input: TabInput & Named & { doubleClick?: boolean; button?: string; modifiers?: string[] }) {
  checkTarget(input);
  const t = await prepareChange(input, "Clicking", "snapshot");
  return step(t, async () => {
    const ref = await targetRef(t, input);
    const action = input.doubleClick ? "dblclick" : input.button === "right" ? "rightclick" : "click";
    const mods = Array.isArray(input.modifiers) ? input.modifiers.filter((m): m is "Shift" | "Control" | "Alt" | "Meta" => ["Shift", "Control", "Alt", "Meta"].includes(m)) : undefined;
    const r = await actOnRef(t, ref, "Click", "Click", (rf) => ({ action, ref: rf, ...(mods?.length ? { modifiers: mods } : {}) }));
    await settled(t.tab.id, tuning.graceMs);
    return withNotes(t, { ok: true, clicked: { role: r.node?.role ?? "", name: clipText(r.node?.name ?? "", 120) }, navigated: !!r.value.navigated, ...trace(r), ...pageIdentity(t) });
  });
}

export async function fillAction(input: TabInput & Named & { text?: string; submit?: boolean }) {
  checkTarget(input);
  if (typeof input?.text !== "string") throw new MiniApiError("invalid_input", "text is required (it may be empty to clear the field).");
  if (input.text.length > 20000) throw new MiniApiError("invalid_input", "text is too long (at most 20,000 characters).");
  const t = await prepareChange(input, "Filling a field", "snapshot");
  return step(t, async () => {
    const ref = await targetRef(t, input);
    const guard = sensitiveField(nodeOf(t, ref));
    if (guard) throw new MiniApiError("denied_by_rule", `Guard is on: the agent doesn't touch ${guard}s. The person can fill it in, or use a saved login through the vault.`);
    const r = await actOnRef(t, ref, "Fill", "Fill", (rf) => ({ action: "fill", ref: rf, text: input.text, clear: true }));
    // After a re-found ref the guard must hold for the field that was really filled.
    const filled = sensitiveField(r.node);
    if (filled && r.ref !== ref) throw new MiniApiError("denied_by_rule", `Guard is on: the agent doesn't touch ${filled}s.`);
    let navigated = !!r.value.navigated;
    // An unsettled fill is not followed by Enter: submitting a value that may not be in the field yet is a blind retry of the page's state.
    const submit = !!input.submit && !unsettled(r.value);
    let p: { value: Acted } | undefined;
    if (submit) {
      p = await withRef<Acted>(t, r.ref, "Submit", (rf) => wv.perform(t.wvId, { action: "press", ref: rf, key: "Enter" }));
      navigated = navigated || !!p.value.navigated;
      await settled(t.tab.id, tuning.graceMs);
    }
    return withNotes(t, { ok: true, filled: { role: r.node?.role ?? "", name: clipText(r.node?.name ?? "", 120) }, submitted: submit, navigated, ...trace(r, p?.value), ...pageIdentity(t) });
  });
}

/** What the agent is told when a batch ends early: the fields still to fill need a fresh look at the page first. */
const STOP_UNSETTLED = "A dialog opened before this field finished, so the rest was not typed. Answer the dialog, take a new snapshot and fill the remaining fields.";
const STOP_NAVIGATED = "The page moved, so the rest was not typed. Take a new snapshot and fill the remaining fields.";
const STOP_REMAPPED = "The page changed while filling, so the rest was not typed. Take a new snapshot and fill the remaining fields.";
const STOP_SLOW = "This took too long, so the rest was not typed. Take a new snapshot and fill the remaining fields.";
/** A batch ends by itself before the host gives up on the action (60 s in the manifest), so no typing goes on after a timeout. */
const FILL_FORM_BUDGET_MS = 45_000;
const originOf = (url: string): string => { try { return new URL(url).origin; } catch { return url; } };

/** Several text fields of one form, one approval. Never presses Enter or a button. Typed text is never put in a result or an error. */
export async function fillFormAction(input: TabInput & { fields?: unknown }) {
  const list = input?.fields;
  // The cheap checks come first: a bad call never asks about the person's own tab.
  if (!Array.isArray(list) || list.length === 0) throw new MiniApiError("invalid_input", "Give at least one field to fill.");
  if (list.length > FILL_FORM_MAX) throw new MiniApiError("invalid_input", `A form can have at most ${FILL_FORM_MAX} fields filled at once.`);
  const t = await prepareChange(input, "Filling in a form", "snapshot");
  return step(t, async () => {
    // The whole batch is checked before anything is typed.
    const plan = fillFormPlan(list, (ref) => nodeOf(t, ref));
    if (!plan.ok) throw new MiniApiError(plan.code, plan.message);
    const total = plan.fields.length;
    const labels: { role: string; name: string }[] = [];
    const values: Acted[] = [];
    let navigated = false;
    let trusted = true;
    let remapped: { from: string; to: string } | undefined;
    let stopped = "";
    const began = Date.now();
    const origin = originOf(tabNow(t.tab).url);
    try {
      for (const [i, f] of plan.fields.entries()) {
        if (i > 0) {
          // What wait_for checks between polls: Stop, a take-over, a closed tab and a caller that has gone.
          await assertStillAllowed(t.tab.id, input);
          await assertMayChange(tabNow(t.tab));
          if (callOf(input)?.done) throw new MiniApiError("conflict", "The caller stopped filling in the form.");
          // A dialog or a slow page ends the batch with what was typed so far, as a result and not as an error.
          try { assertNotBlocked({ id: t.tab.id }); } catch (e) {
            if (!(e instanceof BlockedByDialog)) throw e;
            stopped = `A dialog opened after ${labels.length} of ${total} fields were typed, so the rest was not typed. Answer the dialog, take a new snapshot and fill the remaining fields.`;
            break;
          }
          if (Date.now() - began > FILL_FORM_BUDGET_MS) { stopped = STOP_SLOW; break; }
        }
        const r = await actOnRef(t, f.ref, "Fill", "Fill", (rf) => {
          // A page that moved to another site is never typed into, even where the same role and name turn up again.
          if (originOf(tabNow(t.tab).url) !== origin) throw new MiniApiError("conflict", "The page moved to another site, so nothing more was typed. Take a new snapshot.");
          // The guard holds for the element about to receive the text, which is another one after a re-found ref.
          const again = fillFormPlan([{ ref: rf, text: f.text }], (x) => nodeOf(t, x));
          if (!again.ok) throw new MiniApiError(again.code, again.message);
          return { action: "fill", ref: rf, text: f.text, clear: true };
        });
        values.push(r.value);
        labels.push({ role: r.node?.role ?? "", name: clipText(r.node?.name ?? "", 120) });
        navigated = navigated || !!r.value.navigated;
        trusted = trusted && !!r.value?.trusted;
        if (r.remapped) remapped = r.remapped;
        // A re-found ref replaced the cached refs, so the old refs of the later fields no longer belong to the page.
        if (i < total - 1) stopped = unsettled(r.value) ? STOP_UNSETTLED : r.value.navigated ? STOP_NAVIGATED : r.remapped ? STOP_REMAPPED : "";
        if (stopped) break;
      }
    } catch (e) {
      // Some fields are typed already: say how many, never which text.
      if (labels.length > 0 && e instanceof MiniApiError) {
        const said = e.message.trim();
        throw new MiniApiError(e.code, `${said}${/[.!?]$/.test(said) ? "" : "."} ${labels.length} of ${total} fields were already filled.`, e.status, e.detail);
      }
      throw e;
    }
    const filled = values.filter((v) => !unsettled(v)).length;
    return withNotes(t, { ok: true, filled, total, fields: labels, submitted: false, navigated, trusted, ...(remapped ? { remapped } : {}), ...outcome(...values), ...(stopped ? { stopped } : {}), ...pageIdentity(t) });
  });
}

const KEY = /^[\p{L}\p{N}+_ .,;'`\-=[\]\\/]{1,40}$/u;
export async function pressAction(input: TabInput & { key?: string; ref?: string }) {
  if (typeof input?.key !== "string" || !KEY.test(input.key.trim())) throw new MiniApiError("invalid_input", 'key must be a key name or chord such as "Enter", "Escape", "ArrowDown" or "Control+a".');
  const ref = input.ref === undefined ? undefined : needRef(input.ref);
  const t = await prepareChange(input, "Pressing a key", "snapshot");
  return step(t, async () => {
    const key = input.key!.trim();
    await announce(t, ref, `Press ${key}`);
    const r = ref ? await withRef<Acted>(t, ref, "Press", (rf) => wv.perform(t.wvId, { action: "press", ref: rf, key })) : { value: await wv.perform(t.wvId, { action: "press", key }).catch((e) => agentError(e, "Press")), ref: "", remapped: undefined };
    if (/^(enter|return)$/i.test(key.split("+").pop() ?? "")) await settled(t.tab.id, tuning.graceMs);
    return withNotes(t, { ok: true, key, navigated: !!r.value.navigated, ...trace(r), ...pageIdentity(t) });
  });
}

export async function selectAction(input: TabInput & Named & { values?: string[] }) {
  checkTarget(input);
  const values = Array.isArray(input?.values) ? input.values.filter((v): v is string => typeof v === "string").slice(0, 20) : [];
  if (!values.length) throw new MiniApiError("invalid_input", "values must list at least one option to choose, by its text or value.");
  const t = await prepareChange(input, "Choosing an option", "snapshot");
  return step(t, async () => {
    const ref = await targetRef(t, input);
    const r = await actOnRef(t, ref, "Select", "Choose", (rf) => ({ action: "select", ref: rf, values }));
    return withNotes(t, { ok: true, selected: values, ...trace(r), ...pageIdentity(t) });
  });
}

export async function hoverAction(input: TabInput & { ref?: string }) {
  const ref = needRef(input?.ref);
  const t = await prepare(input, "Hovering", "snapshot");
  return step(t, async () => {
    const r = await actOnRef(t, ref, "Hover", "Hover", (rf) => ({ action: "hover", ref: rf }));
    return withNotes(t, { ok: true, hovered: { role: r.node?.role ?? "", name: clipText(r.node?.name ?? "", 120) }, ...trace(r), ...pageIdentity(t) });
  });
}

export async function scrollAction(input: TabInput & { ref?: string; direction?: string; pages?: number; deltaX?: number; deltaY?: number }) {
  const ref = input?.ref === undefined ? undefined : needRef(input.ref);
  const t = await prepare(input, "Scrolling", "snapshot");
  return step(t, async () => {
    const explicit = input.direction !== undefined || input.pages !== undefined || input.deltaX !== undefined || input.deltaY !== undefined;
    if (ref && !explicit) {
      // A ref alone: bring that element into view.
      const r = await actOnRef(t, ref, "Scroll", "Scroll to", (rf) => ({ action: "scroll", ref: rf }));
      return withNotes(t, { ok: true, ...trace(r), ...pageIdentity(t) });
    }
    const delta = scrollDelta(input);
    if (ref) {
      const r = await actOnRef(t, ref, "Scroll", "Scroll", (rf) => ({ action: "scroll", ref: rf, delta }));
      return withNotes(t, { ok: true, delta, ...trace(r), ...pageIdentity(t) });
    }
    // The page itself: wheel over the middle of the visible area.
    let size = { w: 800, h: 600 };
    try { const v = await evalIn<{ w: number; h: number }>(t.tab.id, viewportScript); if (v?.w > 0 && v?.h > 0) size = v; } catch { /* the default is fine */ }
    setAgentStep(t.tab.id, "Scrolling");
    const r = await wv.perform(t.wvId, { action: "scroll", point: { x: Math.round(size.w / 2), y: Math.round(size.h / 2) }, delta }).catch((e) => agentError(e, "Scroll"));
    return withNotes(t, { ok: true, delta, trusted: !!r?.trusted, ...outcome(r), ...pageIdentity(t) });
  });
}

// ---------------------------------------------------------------- browser.wait_for.v1

export async function waitForAction(input: TabInput & { text?: string; textGone?: string; ref?: string; state?: string; navigation?: boolean; networkIdle?: boolean; timeoutSec?: number }) {
  const conds = [typeof input?.text === "string" && input.text, typeof input?.textGone === "string" && input.textGone, typeof input?.ref === "string" && input.ref, input?.navigation === true, input?.networkIdle === true].filter(Boolean).length;
  if (conds !== 1) throw new MiniApiError("invalid_input", "Give exactly one thing to wait for: text, textGone, ref, navigation or networkIdle.");
  const seconds = waitSeconds(input.timeoutSec);
  const t = await prepare(input, "Waiting", input.ref ? "snapshot" : undefined);
  return step(t, async () => {
    const started = Date.now();
    const deadline = started + seconds * 1000;
    const tabId = t.tab.id;
    const call = callOf(input);
    const stillOk = async () => {
      await assertStillAllowed(tabId, input);
      assertNotBlocked({ id: tabId });
      if (call?.done) throw new MiniApiError("conflict", "The caller stopped waiting.");
    };
    const timedOut = (what: string) => new MiniApiError("timeout", `Waited ${seconds} s for ${what}. It didn't happen. Call browser.snapshot.v1 to see where the page is.`);
    let matched: string;

    /** Check `probe` until it is true; Stop and a take-over end the wait. A change to the tab's page (a load, the URL,
     *  title or progress) checks again at once, and so does a change inside the page when `dom` is set (the page's
     *  DOM-change notices, armed only for this wait); otherwise checks start quick (most waits end within a few
     *  hundred ms) and back off to `pollMs` so a long wait costs a page script only a couple of times a second. */
    const until = async (probe: () => Promise<boolean>, what: string, dom = false) => {
      const signal = dom ? watchDom(tabId, t.wvId, deadline) : undefined;
      try {
        let gap = tuning.pollMinMs;
        for (;;) {
          await stillOk();
          // Cleared before the check: a change while it runs checks again.
          if (signal) signal.changed = false;
          if (await probe()) return;
          if (Date.now() >= deadline) throw timedOut(what);
          await nap(tabId, Math.min(gap, Math.max(1, deadline - Date.now())), signal);
          gap = Math.min(gap * 2, tuning.pollMs);
        }
      } finally {
        signal?.stop();
      }
    };

    if (input.text) {
      const want = input.text.slice(0, 500);
      setAgentStep(tabId, `Waiting for “${clipText(want, 50)}”`);
      await until(async () => { try { return !!(await readWhole(tabId, () => evalIn<boolean>(tabId, hasTextScript(want)))); } catch { return false; } }, `the text “${clipText(want, 80)}”`, true);
      matched = "text";
    } else if (input.textGone) {
      const want = input.textGone.slice(0, 500);
      setAgentStep(tabId, `Waiting for “${clipText(want, 50)}” to go`);
      await until(async () => { try { return !(await readWhole(tabId, () => evalIn<boolean>(tabId, hasTextScript(want)))); } catch { return false; } }, `the text “${clipText(want, 80)}” to disappear`, true);
      matched = "textGone";
    } else if (input.ref) {
      const ref = needRef(input.ref);
      const gone = input.state === "gone";
      setAgentStep(tabId, gone ? "Waiting for an element to go" : "Waiting for an element");
      await until(async () => {
        const s = await takeSnapshot(t);
        const there = s.nodes.some((n) => n.ref === ref);
        return gone ? !there : there;
      }, gone ? `element ${ref} to disappear` : `element ${ref} to appear`, true);
      matched = gone ? "refGone" : "ref";
    } else if (input.navigation) {
      setAgentStep(tabId, "Waiting for the page to load");
      const ok = await waitNextLoad(tabId, Math.max(1, deadline - Date.now()), () => { const x = tabs.value.tabs.find((y) => y.id === tabId); return !x || (x.agent && x.control === "person"); });
      await stillOk();
      if (!ok) throw timedOut("the page to finish loading");
      matched = "navigation";
    } else {
      setAgentStep(tabId, "Waiting for the page to settle");
      let next: number | undefined, quietSince = Date.now();
      const net = !reportsUnsupported(t.features, "network");
      await until(async () => {
        if (pages.value[tabId]?.loading) { quietSince = Date.now(); return false; }
        if (net) {
          try {
            const r = await wv.network(t.wvId, { since: next, limit: 1 });
            if (next !== undefined && r.next !== next) quietSince = Date.now();
            next = r.next;
          } catch { /* no network log here: the page's own loading state has to do */ }
        }
        return Date.now() - quietSince >= tuning.quietMs;
      }, "the network to go quiet");
      matched = "networkIdle";
    }
    return withNotes(t, { ok: true, matched, waitedMs: Date.now() - started, ...pageIdentity(t) });
  });
}

// ---------------------------------------------------------------- browser.console.v1 and browser.network.v1

const SECRET_QUERY = /token|key|secret|auth|pass|sess|sid|code|sig|credential|bearer/i;
/** A request address without secrets: values of query parameters that look like tokens or keys are removed. */
export function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.username || u.password) { u.username = ""; u.password = ""; }
    for (const k of [...u.searchParams.keys()]) if (SECRET_QUERY.test(k)) u.searchParams.set(k, "removed");
    if (SECRET_QUERY.test(u.hash.slice(1).split("=")[0] ?? "") && u.hash.includes("=")) u.hash = "#removed";
    return clipText(u.toString(), 300);
  } catch { return clipText(raw.replace(/[?#].*$/, ""), 300); }
}

export async function consoleAction(input: TabInput & { since?: number; levels?: string[]; limit?: number }) {
  const t = await prepare(input, "Reading the console", "console");
  return step(t, async () => {
    setAgentStep(t.tab.id, "Reading the page's console");
    const limit = Math.min(200, Math.max(1, Math.floor(Number(input?.limit) || 100)));
    const levels = Array.isArray(input?.levels) ? input.levels.filter((l) => ["error", "warning", "info", "log", "debug"].includes(l)) : undefined;
    const r = await wv.consoleLog(t.wvId, { ...(typeof input?.since === "number" ? { since: input.since } : {}), ...(levels?.length ? { levels } : {}), limit }).catch((e) => agentError(e, "Reading the console"));
    const entries = (r?.entries ?? []).slice(0, limit).map((e) => ({ seq: e.seq, level: e.level, text: clipText(String(e.text ?? ""), 500), ...(e.source ? { source: clipText(String(e.source), 200) } : {}), ...(e.line ? { line: e.line } : {}), ts: e.ts }));
    const injection = scanAll(entries.map((e) => e.text));
    const source = sourceOf(tabNow(t.tab).url, "the page");
    return withNotes(t, { ...pageIdentity(t), entries, next: r?.next ?? 0, injection, untrusted: untrustedEnvelope(source, ["entries"], injection) });
  });
}

export async function networkAction(input: TabInput & { since?: number; limit?: number; failedOnly?: boolean; urlContains?: string }) {
  const t = await prepare(input, "Reading the network log", "network");
  return step(t, async () => {
    setAgentStep(t.tab.id, "Reading the page's network log");
    const limit = Math.min(200, Math.max(1, Math.floor(Number(input?.limit) || 100)));
    const r = await wv.network(t.wvId, { ...(typeof input?.since === "number" ? { since: input.since } : {}), limit: input?.failedOnly || input?.urlContains ? 500 : limit }).catch((e) => agentError(e, "Reading the network log"));
    const needle = typeof input?.urlContains === "string" ? input.urlContains.toLowerCase() : "";
    const entries = (r?.entries ?? [])
      .filter((e) => (!input?.failedOnly || e.failed || (typeof e.status === "number" && e.status >= 400)) && (!needle || String(e.url).toLowerCase().includes(needle)))
      .slice(0, limit)
      .map((e) => ({ seq: e.seq, ...(e.method ? { method: e.method } : {}), url: redactUrl(String(e.url)), ...(e.status !== undefined ? { status: e.status } : {}), ...(e.type ? { type: e.type } : {}), ...(e.ms !== undefined ? { ms: e.ms } : {}), ...(e.bytes !== undefined ? { bytes: e.bytes } : {}), ...(e.failed ? { failed: true } : {}), ts: e.ts }));
    const injection = scanAll(entries.map((e) => e.url));
    const source = sourceOf(tabNow(t.tab).url, "the page");
    return withNotes(t, { ...pageIdentity(t), entries, next: r?.next ?? 0, complete: r?.complete !== false, injection, untrusted: untrustedEnvelope(source, ["entries"], injection) });
  });
}

export async function learnApiAction(input: TabInput & { do?: string }) {
  const t = await prepare(input, "Learning what the page does");
  return step(t, async () => {
    setAgentStep(t.tab.id, "Learning what the page does");
    const { learnOn } = await import("./siteApi/learnAction");
    return { ...pageIdentity(t), ...(await learnOn(t.tab, input)) };
  });
}

export const AUTOMATION_ACTIONS: Record<string, (input: any) => Promise<unknown>> = {
  "browser.snapshot.v1": snapshotAction,
  "browser.fill.v1": fillAction,
  "browser.fill_form.v1": fillFormAction,
  "browser.press.v1": pressAction,
  "browser.select.v1": selectAction,
  "browser.hover.v1": hoverAction,
  "browser.scroll.v1": scrollAction,
  "browser.wait_for.v1": waitForAction,
  "browser.console.v1": consoleAction,
  "browser.network.v1": networkAction,
  "browser.siteapi.learn.v1": learnApiAction,
};

/** Forget everything remembered about a page when it closes. */
export function forgetTarget(tabId: string, wvId?: string) { refs.delete(tabId); forgetAgentSteps(tabId); if (wvId) forgetOverlay(wvId); }
onPageClosed(forgetTarget);
