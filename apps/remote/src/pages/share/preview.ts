// What an opened file would add, told by the apps that are installed here and never by the file: each step in order with what is filled in,
// what a press changes, sends or deletes, what is missing, and what was left out. Then the one change that adds what was ticked.
import { coerceForm, initialValues, prettyAction, schemaFields } from "../../model";
import type { RemoteActionSchema, RemoteAppDescriptor } from "../../protocol";
import { MAX_PAGES, copyName, newId, stepAsks, stepConfirm, stepNow, type ActionStep, type ButtonPage, type Change, type PageButton, type PagesDoc, type Step } from "../model";
import { filledIn, showValue, withoutSecrets, type FilePage, type Filled } from "./file";

type Apps = readonly RemoteAppDescriptor[];

/** What a step does to things, worst first. `unknown`: its app is not here to say. */
export const EFFECTS = ["final", "money", "out", "deletes", "unknown", "changes", "none"] as const;
export type Effect = (typeof EFFECTS)[number];
export const EFFECT_WORDS: Record<Exclude<Effect, "none">, string> = {
  final: "Can't be undone", money: "Can cost money", out: "Sends outside Mini", deletes: "Deletes something", unknown: "Can't be checked", changes: "Changes things in Mini",
};
/** The ones a person should see before anything else. */
export const isRisky = (e: Effect): boolean => e === "final" || e === "money" || e === "out" || e === "deletes";

const DELETES = /^(?:delete|remove|empty|clear|erase|discard|trash|wipe|forget|reset)\b/i;
const PAYS = /^(?:pay|buy|order|purchase|subscribe|donate|tip|top up)\b/i;
const COSTS = /\b(?:costs? money|(?:is|are|be) charged|uses? (?:up )?(?:your )?(?:paid )?(?:credits?|allowance)|spends? (?:money|credits?))\b/i;

/** By the installed action's own effect, and its own title where the effect is wider than the words ("Delete a bill" only changes this Mini). */
export function effectsOf(a: Pick<RemoteActionSchema, "sideEffect" | "title" | "description">): Effect[] {
  const out: Effect[] = [];
  if (a.sideEffect === "destructive") out.push("final");
  if (a.sideEffect !== "none" && (PAYS.test(a.title) || COSTS.test(a.description ?? ""))) out.push("money");
  if (a.sideEffect === "external") out.push("out");
  if (a.sideEffect !== "none" && a.sideEffect !== "destructive" && DELETES.test(a.title)) out.push("deletes");
  if (a.sideEffect === "local" && !out.length) out.push("changes");
  // One this version does not know is not called harmless.
  if (!["none", "local", "external", "destructive"].includes(a.sideEffect)) out.push("unknown");
  return out.length ? out : ["none"];
}

export interface StepView {
  title: string;
  appName: string;
  app?: RemoteAppDescriptor;
  effects: Effect[];
  /** Why it cannot run here. Its title is then only what the file calls it. */
  missing?: string;
  /** What Remote asks before it runs, every time. */
  confirm: string | null;
  values: { title: string; value: string }[];
  asks: string[];
  /** Filled in by the file, and left out: no field takes it, or it does not fit the field. */
  dropped: string[];
  /** Left out because it looks like a secret. */
  left: string[];
}
export interface ButtonView { button: PageButton; steps: StepView[]; effects: Effect[]; missing: string[] }
export interface PageView {
  /** As it would be added: names of installed apps and actions are their own, and what was left out is gone. */
  page: ButtonPage;
  buttons: ButtonView[];
  unread: number;
  over: number;
  /** The app it comes up with, or why it will not. */
  tied?: { name: string; here: boolean };
}

/** Whether a value is one the field takes. The form's own check, and no text where a yes or a list belongs. */
function fits({ field, value, raw }: Filled): boolean {
  const type = (raw as { type?: unknown } | undefined)?.type;
  if (value === null) return Array.isArray(type) && type.includes("null");
  if (field.type === "boolean" ? typeof value !== "boolean"
    : field.type === "number" || field.type === "integer" ? typeof value !== "number"
    : field.type === "list" ? !Array.isArray(value) || value.some((x) => typeof x !== (field.itemType ?? "string"))
    : field.type === "json" ? typeof value !== "object" || (type === "array") !== Array.isArray(value)
    : typeof value !== "string" && typeof value !== "number") return false;
  if (field.type === "json" || value === "") return true;
  const one = { ...field, key: "v", path: ["v"], type: field.type!, title: field.title, required: false };
  return coerceForm([one], initialValues([one], { v: value })).ok;
}

const missing = (s: Step, apps: Apps): string => {
  const app = apps.find((a) => a.id === s.appId);
  return !app ? `${s.appName} is not in Mini here, or it is turned off.` : s.kind === "open" ? `${app.name} has nothing to open.` : `${app.name} here can't do this.`;
};

function viewStep(s: Step, apps: Apps): { step: Step; view: StepView } {
  const now = stepNow(s, apps);
  if (s.kind === "open") {
    const view = { appName: now.ok ? now.app.name : s.appName, effects: ["none"] as Effect[], confirm: null, values: [], asks: [], dropped: [], left: [] };
    return now.ok ? { step: { ...s, appName: now.app.name }, view: { ...view, title: `Open ${now.app.name}`, app: now.app } } : { step: s, view: { ...view, title: `Open ${s.appName}`, missing: missing(s, apps) } };
  }
  const action = now.ok ? now.action : undefined;
  const { values, extra } = filledIn(s.input, action?.input, !!action);
  const wrong = action ? values.filter((f) => !fits(f)) : [];
  const { step, kept, left } = withoutSecrets(s, values.filter((f) => !wrong.includes(f)));
  const show = kept.map((f) => ({ title: f.field.title, value: showValue(f.value) })), dropped = [...extra, ...wrong.map((f) => f.field.title)];
  if (!now.ok || !action) {
    const app = apps.find((a) => a.id === s.appId);
    return { step: { ...step, ...(app ? { appName: app.name } : {}) }, view: { title: s.title, appName: app?.name ?? s.appName, app, effects: ["unknown"], missing: missing(s, apps), confirm: null, values: show, asks: (step.ask ?? []).map((k) => k.split(".").map(prettyAction).join(" / ")), dropped, left } };
  }
  // What did not fit is asked for at every press, and so is what looked like a secret. A field the action does not have is not.
  const fields = titles(action), ask = [...(step.ask ?? []), ...wrong.map((f) => f.field.key)].filter((k, i, l) => l.indexOf(k) === i && fields.has(k));
  const { ask: _a, ...rest } = step;
  const clean: ActionStep = { ...rest, title: action.title, appName: now.app.name, ...(ask.length ? { ask } : {}) };
  return {
    step: clean,
    view: { title: action.title, appName: now.app.name, app: now.app, effects: effectsOf(action), confirm: stepConfirm(now.app, action), values: show, asks: stepAsks(clean, action).map((k) => fields.get(k) ?? k), dropped, left },
  };
}
const titles = (action: RemoteActionSchema): Map<string, string> => new Map(schemaFields(action.input).map((f) => [f.key, f.title]));

export function viewPages(pages: readonly FilePage[], apps: Apps): PageView[] {
  return pages.map(({ page, unread, over }) => {
    const buttons = page.buttons.map((b): ButtonView => {
      const all = b.steps.map((s) => viewStep(s, apps)), steps = all.map((x) => x.view), has = new Set(steps.flatMap((s) => s.effects));
      return { button: { ...b, steps: all.map((x) => x.step) }, steps, effects: EFFECTS.filter((e) => e !== "none" && has.has(e)), missing: [...new Set(steps.flatMap((s) => (s.missing ? [s.missing] : [])))] };
    });
    const app = apps.find((a) => a.id === page.appId);
    return { page: { ...page, ...(app ? { appName: app.name } : {}), buttons: buttons.map((b) => b.button) }, buttons, unread, over, ...(page.appId ? { tied: { name: app?.name ?? page.appName ?? page.appId, here: !!app } } : {}) };
  });
}

// ---------------------------------------------------------------- adding

export type How = "beside" | "replace";
export interface Chosen { page: ButtonPage; how: How }

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const pageNamed = (doc: PagesDoc, name: string): ButtonPage | undefined => doc.pages.find((p) => same(p.name, name));
/** How many more pages fit. Pages this version cannot read take a place too. */
export const roomFor = (doc: PagesDoc): number => Math.max(0, MAX_PAGES - doc.pages.length - (doc.unread?.length ?? 0));
/** What each page will be called, in order, and which one of the person's own it takes the place of. */
export function plan(doc: PagesDoc, picks: readonly Chosen[]): { name: string; instead?: ButtonPage }[] {
  const names = doc.pages.map((p) => p.name), used = new Set<string>();
  return picks.map(({ page, how }) => {
    const old = how === "replace" ? doc.pages.find((p) => same(p.name, page.name) && !used.has(p.id)) : undefined;
    if (old) { used.add(old.id); return { name: old.name, instead: old }; }
    const name = names.some((n) => same(n, page.name)) ? copyName(page.name, names) : page.name;
    names.push(name);
    return { name };
  });
}

const quoted = (l: readonly string[]) => (l.length === 1 ? `“${l[0]}”` : `${l.length} pages`);

/** One change that adds every ticked page or none of them, and its way back. Every id is a new one. */
export function addFrom(picks: readonly Chosen[], doc: PagesDoc): { change: Change; back: Change; first: string; said: string } {
  const fresh = picks.map(({ page, how }) => ({ how, page: { ...structuredClone(page), id: newId("p"), buttons: page.buttons.map((b) => ({ ...structuredClone(b), id: newId("b") })) } }));
  const was = new Map<string, ButtonPage>();
  const change: Change = (d) => {
    if (d.pages.some((p) => p.id === fresh[0]?.page.id)) return d;
    was.clear();
    const to = plan(d, fresh);
    if (to.filter((t) => !t.instead).length > roomFor(d)) throw new Error(`You can have ${MAX_PAGES} pages, and there is room for ${roomFor(d)} more. Nothing was added.`);
    let pages = d.pages;
    fresh.forEach(({ page }, i) => {
      const { name, instead } = to[i]!;
      if (instead) was.set(page.id, instead);
      // An app that brings up one of the person's own pages keeps doing that.
      const { appId, appName, ...rest } = page;
      const free = appId && !pages.some((p) => p.appId === appId && p.id !== instead?.id);
      const next: ButtonPage = { ...rest, name, ...(free ? { appId, appName: appName ?? appId } : {}) };
      pages = instead ? pages.map((p) => (p.id === instead.id ? next : p)) : [...pages, next];
    });
    return { ...d, pages };
  };
  const back: Change = (d) => ({ ...d, pages: d.pages.flatMap((p) => { const old = was.get(p.id); return old ? [old] : fresh.some((f) => f.page.id === p.id) ? [] : [p]; }) });
  const to = plan(doc, fresh), put = to.filter((t) => t.instead).map((t) => t.name), added = to.filter((t) => !t.instead).map((t) => t.name);
  const said = [added.length ? `${quoted(added)} ${added.length === 1 ? "was" : "were"} added.` : "", put.length ? `${quoted(put)} ${put.length === 1 ? "was" : "were"} replaced.` : ""].filter(Boolean).join(" ");
  return { change, back, first: fresh[0]?.page.id ?? "", said };
}

/** A page with only the buttons that are ticked. */
export const onlyTicked = (page: ButtonPage, off: ReadonlySet<string>): ButtonPage => ({ ...page, buttons: page.buttons.filter((b) => !off.has(b.id)) });
