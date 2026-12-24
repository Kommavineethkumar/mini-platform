// Fill in your details (Labs, `labsDetails`; docs/design/fill-details.md), the live half. The rules are core/details.ts and
// core/detailsFields.ts, the page script core/detailsPage.page.js, the look ui/DetailsPanel.tsx and ui/DetailsDialog.tsx.
//
// Where the details are: one key of the Browser's own storage, which Mini seals on this device (docs/design/data-protection.md).
// They are read when the person opens the list or their details, and forgotten here when they close it. No agent action, widget or
// message reads that key; the only place a detail goes is a field the person saw listed and pressed for.
import { signal } from "@preact/signals";
import { checkLink } from "./core/linkSafety";
import { holdsAny, lateOption, planFor, readKept, safePage, scopeOf, setFromTyped, NOTHING_KEPT, dropSet, filledWords, putSet, type DetailSet, type Kept, type Plan, type Row, type Target } from "./core/details";
import { kindOf } from "./core/detailsFields";
import { callScript, fillOps, focusScript, installScript, newKey, readCheck, readField, readLook, readTyped, readUndo, readWent, type Look } from "./core/detailsPage";
import { KV, type Tab } from "./core/types";
import { hostOf } from "./core/url";
import { detailsDialog, detailsOffer, detailsOn, detailsPanel, mayFill } from "./detailsGate";
import { mini } from "./mini";
import { answersScripts, cover, evalIn, pages, visible } from "./pages";
import { activeTab, settings, tabs } from "./state";

export const POLL_MS = 700, ASK_MS = 2500, SETTLE_MS = 350, UNDO_MS = 60_000, EARLY_MS = 250;
const LATE_TRIES = 5;
export const detailsTuning = { settleMs: SETTLE_MS };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- what is kept

/** The person's details while they are looked at; null while nothing of the feature is open. */
export const keptDetails = signal<Kept | null>(null);
/** All that is remembered in between: whether there are any, and whether the person said not now to making some. */
const about = signal<{ any: boolean; quiet: boolean }>({ any: false, quiet: false });
let users = 0;

const workspaceNow = (): string | undefined => mini.context?.workspace;
const note = (k: Kept) => { about.value = { any: k.sets.length > 0, quiet: k.quiet === true }; };

/** Read them for as long as something shows them. Answers false when they couldn't be read. The function lets go of them. */
export function useKept(): { ready: Promise<boolean>; done(): void } {
  users++;
  let live = true;
  const ready = read().then((k) => { if (k && live) keptDetails.value = k; return !!k; });
  return { ready, done: () => { if (!live) return; live = false; if (--users === 0) keptDetails.value = null; } };
}
async function read(): Promise<Kept | null> {
  const workspace = workspaceNow();
  try {
    mini.kv.invalidate?.(KV.details);
    const k = readKept(await mini.kv.get<unknown>(KV.details));
    if (workspace !== workspaceNow()) return null;
    note(k);
    return k;
  } catch { return null; }
}
let writes: Promise<unknown> = Promise.resolve();
/** Change what is kept, over what another Browser view may have kept since. False when nothing was saved. */
function change(fn: (k: Kept) => Kept | null): Promise<boolean> {
  const workspace = workspaceNow();
  const run = writes.then(async () => {
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const raw = await mini.kv.get<unknown>(KV.details);
        if (workspace !== workspaceNow()) return false;
        const next = fn(readKept(raw));
        if (!next) return false;
        const value = next.sets.length || next.quiet ? next : undefined;
        const swapped = await mini.kv.compareExchange?.(KV.details, raw, value);
        if (swapped === false) { mini.kv.invalidate?.(KV.details); continue; }
        if (swapped === undefined) await (value ? mini.kv.set(KV.details, value) : mini.kv.delete(KV.details));
        if (workspace === workspaceNow()) { note(next); if (users) keptDetails.value = next; }
        return true;
      }
    } catch { /* said by the caller */ }
    return false;
  });
  writes = run;
  return run;
}
export const saveSet = (set: DetailSet, at?: number): Promise<boolean> => change((k) => putSet(k, set, at));
export const removeSet = (id: string): Promise<boolean> => change((k) => dropSet(k, id));
const removeAll = (): Promise<boolean> => change(() => NOTHING_KEPT);
/** "Not now" before there are any details: don't offer again. The menu still has it. */
const stayQuiet = (): Promise<boolean> => change((k) => (k.sets.length ? k : { sets: [], quiet: true }));

// ---------------------------------------------------------------- the page

type PageRef = { tabId: string; url: string; wvId?: string; loadStart?: number };
const tabOf = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);
/** The page as it is now, when it may be asked at all. */
function pageRef(tabId: string): PageRef | null {
  const tab = tabOf(tabId), p = pages.peek()[tabId];
  if (!detailsOn.peek() || !mayFill(tab) || !p?.wvId || p.loading || p.failed || !answersScripts(tabId)) return null;
  return { tabId, url: tab.url, wvId: p.wvId, loadStart: p.loadStart };
}
const still = (r: PageRef): boolean => { const n = pageRef(r.tabId); return !!n && n.wvId === r.wvId && n.loadStart === r.loadStart && n.url.split("#")[0] === r.url.split("#")[0]; };

/** Run a script in that very page. Null when it moved on, or did not answer in time. */
async function ask(r: PageRef, script: string): Promise<unknown> {
  if (!still(r)) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), ASK_MS); });
  const got = await Promise.race([evalIn<unknown>(r.tabId, script).catch(() => null), late]);
  clearTimeout(timer);
  return still(r) ? got : null;
}

/** Whether Mini warns about this address, also after the person chose to open it anyway. */
const warned = (url: string): boolean => settings.peek().linkSafety && !checkLink(url).ok;

// ---------------------------------------------------------------- the offer

const dismissed = new Set<string>();
const pageKey = (r: Pick<PageRef, "tabId" | "url">) => `${r.tabId} ${r.url.split("#")[0]}`;
let held = 0;

/** One look at the field with focus, on the page in front: how it is marked, never what is in it. */
export async function checkField(): Promise<void> {
  if (held) return;
  const tab = activeTab.peek(), r = tab && !tab.private && visible.peek() && !cover.peek() ? pageRef(tab.id) : null;
  if (!r || !safePage(r.url) || warned(r.url) || dismissed.has(pageKey(r)) || (!about.peek().any && about.peek().quiet)) { setOffer(null); return; }
  const f = readField(await ask(r, focusScript()));
  if (held) return;
  const kind = f && kindOf(f);
  setOffer(kind && kind !== "never" && activeTab.peek()?.id === r.tabId && still(r) ? { tabId: r.tabId, url: r.url, host: hostOf(r.url) } : null);
}
function setOffer(next: typeof detailsOffer.value) {
  const cur = detailsOffer.peek();
  if (cur?.tabId !== next?.tabId || cur?.url !== next?.url) detailsOffer.value = next;
}
/** "Not now": nothing more on this page of this tab; and with no details yet, nowhere. */
export function dismissDetails(tabId: string): void {
  const tab = tabOf(tabId);
  if (tab) { dismissed.add(pageKey({ tabId, url: tab.url })); while (dismissed.size > 200) dismissed.delete(dismissed.values().next().value as string); }
  setOffer(null);
  if (!about.peek().any && tab && !tab.private) void stayQuiet();
}
/** The offer stays as it was while its list covers the page. */
export function holdOffer(): () => void { held++; let done = false; return () => { if (!done) { done = true; held--; } }; }

let stop: (() => void) | null = null;
export function startDetails(): void {
  if (stop) return;
  void read();
  let busy = false;
  const timer = setInterval(() => { if (busy) return; busy = true; void checkField().catch(() => {}).finally(() => { busy = false; }); }, POLL_MS);
  const offContext = mini.on?.("context", () => { detailsPanel.value = null; detailsDialog.value = null; keptDetails.value = null; lastFill = null; about.value = { any: false, quiet: false }; void read(); });
  // The toasts' two buttons. It stays after the switch goes off, for the one that deletes.
  offPress ??= mini.on?.("command", (cmd: { name: string; args?: unknown }) => {
    const action = cmd?.name === "toast.action" ? (cmd.args as { action?: unknown } | undefined)?.action : undefined;
    if (action === UNDO_LABEL) void undoFill();
    else if (action === DELETE_LABEL) void removeAll().then((ok) => (ok ? mini.ui.toast("Your details are deleted from this device.") : mini.ui.toastError("Couldn't delete your details. Turn the switch on and delete them there.")));
  });
  stop = () => { clearInterval(timer); offContext?.(); };
}
let offPress: (() => void) | undefined;
/** The switch went off: nothing runs or shows any more. What is kept stays, and the person is told so once, with the way to delete it. */
export async function stopDetails(): Promise<void> {
  if (!stop) return;
  stop(); stop = null; lastFill = null; held = 0; dismissed.clear(); setOffer(null); keptDetails.value = null;
  if (about.peek().any) mini.ui.toast("Your details are still kept on this device.", DELETE_LABEL);
}
export const UNDO_LABEL = "Undo filling", DELETE_LABEL = "Delete my details";

// ---------------------------------------------------------------- one fill

/** A form that was looked at: where, how its fields are marked, and the script's name in that page. */
export interface Form { page: PageRef; key: string; look: Look; private: boolean; typed: number }
export type Looked = { form: Form } | { why: "unsafe" | "warned" | "none" | "gone" };

/** Look at the form in hand. Runs when the person opens the list, on any page they may fill. */
export async function lookAtForm(tabId: string): Promise<Looked> {
  const page = pageRef(tabId);
  if (!page) return { why: "gone" };
  if (!safePage(page.url)) return { why: "unsafe" };
  if (warned(page.url)) return { why: "warned" };
  const key = newKey();
  await ask(page, installScript(key));
  const look = readLook(await ask(page, callScript(key, "look")));
  if (!look) return { why: "gone" };
  const { known } = scopeOf(look.fields);
  if (!known.length) { void ask(page, callScript(key, "clear")); return { why: "none" }; }
  if (known.some((k) => look.plain.includes(k.f.form))) { void ask(page, callScript(key, "clear")); return { why: "unsafe" }; }
  return { form: { page, key, look, private: tabOf(tabId)?.private === true, typed: known.filter((k) => k.f.has).length } };
}
/** The look the list opens with. The page is asked before the list covers it: the picture of the page taken for that has only a moment. */
let early: { tabId: string; look: Promise<Looked> } | null = null;
export async function openList(at: { tabId: string; x: number; y: number }): Promise<void> {
  const look = lookAtForm(at.tabId);
  early = { tabId: at.tabId, look };
  await Promise.race([look, sleep(EARLY_MS)]);
  if (detailsOn.peek()) detailsPanel.value = at;
}
export function lookFor(tabId: string): Promise<Looked> {
  const e = early;
  early = null;
  return e?.tabId === tabId ? e.look : lookAtForm(tabId);
}
const langOf = (form: Form): string => form.look.lang || (typeof navigator === "undefined" ? "en" : navigator.language) || "en";
export const planOf = (form: Form, set: DetailSet): Plan => planFor(form.look.fields, set, langOf(form));
export const letGo = (form: Form): void => { if (lastFill?.form !== form) void ask(form.page, callScript(form.key, "clear")); };

let lastFill: { form: Form } | null = null;

/** Put the ticked rows, and nothing else, into the page, see that they stay, and say how it went. */
export async function fillForm(form: Form, set: DetailSet, rows: readonly Row[]): Promise<void> {
  const say = (n: number, not: string[]) => { if (n) mini.ui.toast(filledWords(n, not), UNDO_LABEL); else mini.ui.toastError(filledWords(0, not.length ? not : rows.map((r) => r.label.toLowerCase()))); };
  const targets = rows.flatMap((r) => r.targets.map((t) => ({ ...t, row: r }))), now = targets.filter((t) => !t.waits), waiting = targets.filter((t) => t.waits);
  // The country first: a page often draws the rest of an address anew for it.
  now.sort((a, b) => Number(b.row.label === "Country") - Number(a.row.label === "Country"));
  const call = async (list: readonly (Target & { row: Row })[], again: boolean) => readWent(await ask(form.page, callScript(form.key, "fill", fillOps(list), again)), list.length);
  const took = new Set<number>();
  const went = await call(now, false);
  if (!went) { mini.ui.toastError("The page changed before it could be filled. Try again."); return; }
  if (lastFill) void ask(lastFill.form.page, callScript(lastFill.form.key, "clear"));
  const mine = { form };
  lastFill = mine;
  setTimeout(() => { if (lastFill === mine) { lastFill = null; void ask(form.page, callScript(form.key, "clear")); } }, UNDO_MS);
  for (const [n, w] of went.entries()) { const t = now[n]; if (t && w === "ok") took.add(t.i); }
  let lists = waiting, tries = 0, redone = false;
  for (;;) {
    await sleep(detailsTuning.settleMs);
    const ids = [...now, ...waiting].filter((t) => took.has(t.i) || !t.waits).map((t) => t.i);
    const check = readCheck(await ask(form.page, callScript(form.key, "check", ids, lists.map((t) => t.i))), ids.length, lists.length);
    // The page went on to another: what it took, it took.
    if (!check) break;
    for (const [n, h] of check.held.entries()) { const i = ids[n]; if (i !== undefined) { if (h === "ok") took.add(i); else took.delete(i); } }
    // Once more for what the page put back or drew anew, then it is the page's say.
    const lost = now.filter((t) => !took.has(t.i));
    const more: (Target & { row: Row })[] = redone ? [] : lost;
    for (const [n, f] of check.lists.entries()) { const t = lists[n], option = f && !f.off ? lateOption(f, set, langOf(form)) : null; if (t && option) more.push({ i: t.i, option, row: t.row }); }
    if (more.length) {
      if (lost.length) redone = true;
      const again = await call(more, true);
      for (const [n, w] of (again ?? []).entries()) { const t = more[n]; if (t && w === "ok") took.add(t.i); }
      lists = lists.filter((t) => !took.has(t.i));
      if (!again) break;
      continue;
    }
    if (!lists.length || ++tries >= LATE_TRIES) break;
  }
  const not = rows.filter((r) => !r.targets.every((t) => took.has(t.i)));
  say(rows.reduce((n, r) => n + (not.includes(r) ? 0 : 1), 0), not.map((r) => r.label.toLowerCase()));
}

/** Put back what stood in the fields. */
export async function undoFill(): Promise<void> {
  const f = lastFill;
  lastFill = null;
  if (!f) return;
  const r = readUndo(await ask(f.form.page, callScript(f.form.key, "undo")));
  void ask(f.form.page, callScript(f.form.key, "clear"));
  if (!r) mini.ui.toastError("The page has moved on, so there is nothing to put back.");
  else mini.ui.toast(r.left ? `Put back ${r.back}. ${r.left === 1 ? "One field was" : `${r.left} fields were`} changed since, so ${r.left === 1 ? "it stays" : "they stay"}.` : "Put back what was there.");
}

/** Start a set from what the person typed in this form. They pressed for it; a private tab never offers it. */
export async function typedSet(form: Form, id: string, label: string): Promise<DetailSet | null> {
  if (form.private) return null;
  const { known } = scopeOf(form.look.fields), ids = known.map((k) => k.f.i);
  const typed = readTyped(await ask(form.page, callScript(form.key, "read", ids)), ids);
  const set = setFromTyped(form.look.fields, typed, id, label, langOf(form));
  return holdsAny(set) ? set : null;
}

/** Tests: start from nothing. */
export function resetDetails(): void { stop?.(); stop = null; offPress?.(); offPress = undefined; lastFill = null; early = null; held = 0; users = 0; dismissed.clear(); keptDetails.value = null; about.value = { any: false, quiet: false }; detailsOffer.value = null; detailsPanel.value = null; detailsDialog.value = null; }
