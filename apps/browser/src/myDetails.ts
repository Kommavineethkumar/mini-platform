// "Fill in with my details": the live half. The rules are core/formFields.ts and core/formDetails.ts, the page scripts
// core/formFillScript.ts, the dialog ui/MyDetailsDialog.tsx.
//
// Only a person's own press gets here: the row in the Browser's More menu (myDetailsOffer.ts), then the dialog's button. No action is
// declared for it, so neither an agent nor another app can ask for it, and a tab an agent opened is refused whoever asks. The details live in the Browser's own storage under one key, which Mini encrypts on
// this device like the rest of its data; they are read when the dialog opens and are kept in no signal, log or message.
import { planFill, readPageForm, type FillPlan, type PageForm, type PlanRow } from "./core/formFields";
import { emptyFormScript, fillFormScript, fillOrder, readEmptied, readFilled, readFormScript, type Filled } from "./core/formFillScript";
import { DETAIL_LIMITS, NO_DETAILS, readDetails, type DetailSet, type MyDetails } from "./core/formDetails";
import { KV } from "./core/types";
import { capturePageActionSource, isCurrentPageActionSource, type PageActionSource } from "./integrations";
import { mini } from "./mini";
import { evalIn } from "./pages";
import { tabs } from "./state";

// ---------------------------------------------------------------- the saved details

export const loadDetails = async (): Promise<MyDetails> => readDetails(await mini.kv.get<unknown>(KV.myDetails));

/** Save the sets as they are now; none left takes the key away. Throws when they could not be saved. */
export async function saveDetails(sets: readonly DetailSet[]): Promise<MyDetails> {
  const next = readDetails({ sets: sets.slice(0, DETAIL_LIMITS.sets) });
  if (next.sets.length) { await mini.kv.set(KV.myDetails, next); return next; }
  await mini.kv.delete(KV.myDetails);
  lastFill = null;
  return NO_DETAILS;
}

/** The set used last, for the next page. Until Mini closes only: where someone filled a form is not written down. */
let lastSet = "";
export const preferredSet = (d: MyDetails): DetailSet | undefined => d.sets.find((s) => s.id === lastSet) ?? d.sets[0];
export const preferSet = (id: string): void => { lastSet = id; };

// ---------------------------------------------------------------- the page

/** Only over a connection nobody can listen to: https, or an address that never leaves this computer. */
export function isSafeToFill(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && (/^(localhost|\[::1\]|127(\.\d{1,3}){3})$/.test(u.hostname) || u.hostname.endsWith(".localhost"));
}

const sameSite = (a: string, b: string): boolean => { try { return new URL(a).origin === new URL(b).origin; } catch { return false; } };

export type FormRead = { state: "ready"; source: PageActionSource; form: PageForm } | { state: "insecure" | "loading" | "failed" | "changed" | "gone" };

const ANSWER_MS = 8000;
async function ask(tabId: string, script: string): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), ANSWER_MS); });
  return Promise.race([evalIn<unknown>(tabId, script).catch(() => null), late]).finally(() => clearTimeout(timer));
}
const agentTab = (tabId: string) => tabs.peek().tabs.some((t) => t.id === tabId && t.agent);

export async function readForm(tabId: string): Promise<FormRead> {
  const source = capturePageActionSource(tabId);
  if (!source) return { state: "gone" };
  if (agentTab(tabId)) return { state: "failed" };
  if (!isSafeToFill(source.url)) return { state: "insecure" };
  if (source.loading) return { state: "loading" };
  const form = readPageForm(await ask(tabId, readFormScript()));
  if (!capturePageActionSource(tabId)) return { state: "gone" };
  if (!isCurrentPageActionSource(source)) return { state: "changed" };
  if (!form) return { state: "failed" };
  // What is filled in goes only to the address the page gave, so that has to be the site the person sees.
  return sameSite(form.url, source.url) ? { state: "ready", source, form } : { state: "changed" };
}

export interface LastFill { source: PageActionSource; url: string; items: Filled[] }
/** What the last press filled in, for Undo: in memory, for the page it was on. */
let lastFill: LastFill | null = null;
export function lastFillOn(source: PageActionSource | undefined): LastFill | null {
  if (lastFill && !isCurrentPageActionSource(lastFill.source)) lastFill = null;
  return lastFill && source?.tabId === lastFill.source.tabId ? lastFill : null;
}

export type FillResult = { state: "filled"; count: number; missed: number; held: boolean; fill: LastFill | null } | { state: "changed" | "failed" };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** How long a page gets to bring the regions of the country just chosen. */
export const REGION_WAITS_MS = [250, 700, 1200];

/**
 * Fill in the rows the person left ticked. The country goes first, because a page may only then show its regions. A field that was
 * hidden, filled in or taken away since the list was drawn stays as it is.
 */
export async function fillRows(read: { source: PageActionSource; form: PageForm }, rows: readonly PlanRow[], set: DetailSet, waits: readonly number[] = REGION_WAITS_MS): Promise<FillResult> {
  const { source, form } = read;
  const now = () => isCurrentPageActionSource(source) && !agentTab(source.tabId) && isSafeToFill(source.url);
  if (!now()) return { state: "changed" };
  // Only fields that were asked for count as filled in, whatever the page answers.
  const put = async (some: readonly PlanRow[], f: PageForm) => {
    const r = readFilled(await ask(source.tabId, fillFormScript(form.url, some.map((x) => fillOrder(x, f)), Date.now() + ANSWER_MS)));
    return r && { held: r.held, done: r.done.filter((d, i) => some.some((x) => x.key === d.key) && r.done.findIndex((x) => x.key === d.key) === i) };
  };
  const ready = rows.filter((r) => r.option !== -1).sort((a, b) => Number(b.kind === "country") - Number(a.kind === "country"));
  const first = await put(ready, form);
  if (!first) return { state: now() ? "failed" : "changed" };
  const items = [...first.done];
  let held = first.held;
  // A region that waited for its country, or that the page emptied when the country changed.
  for (const ms of rows.some((r) => r.kind === "country") ? waits : []) {
    const left = rows.filter((r) => r.kind === "region" && r.option !== undefined && !items.some((i) => i.key === r.key));
    if (!left.length || !now()) break;
    await wait(ms);
    if (!now()) break;
    const again = readPageForm(await ask(source.tabId, readFormScript()));
    if (!again || !now()) break;
    // The list may ask for something else by now, such as the city: the person ticked a region.
    const come = planFill(again, set).rows.filter((r) => r.kind === "region" && (r.option ?? -1) >= 0 && left.some((l) => l.key === r.key));
    const more = come.length ? await put(come, again) : null;
    if (more) { items.push(...more.done); held ||= more.held; }
  }
  lastFill = items.length ? { source, url: form.url, items } : null;
  return { state: "filled", count: items.length, missed: rows.length - items.length, held, fill: lastFill };
}

export type UndoResult = { state: "emptied"; emptied: number; left: number } | { state: "changed" };

/** Empty what one press filled in. A field the person changed since is theirs and stays. */
export async function undoFill(fill: LastFill): Promise<UndoResult> {
  if (lastFill === fill) lastFill = null;
  if (!isCurrentPageActionSource(fill.source)) return { state: "changed" };
  const done = readEmptied(await ask(fill.source.tabId, emptyFormScript(fill.url, [...fill.items].reverse())));
  return done ? { state: "emptied", ...done } : { state: "changed" };
}

export type { FillPlan, PlanRow };
export { planFill };
