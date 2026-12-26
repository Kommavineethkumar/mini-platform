// What one of the person's own buttons does, told by the apps that are installed now: for the look before it runs, and in a few words
// for its row in Mini's command bar. Pure, and no SDK: the worker makes the rows.
import { isObj, schemaFields } from "../../model";
import type { RemoteAppDescriptor } from "../../protocol";
import { stepAsks, stepConfirm, stepInput, stepNow, stepTitle, type ButtonPage, type PageButton, type PagesDoc, type Step } from "../model";
import { filledIn, showValue, withoutSecrets } from "../share/file";
import { EFFECTS, effectsOf, type Effect, type StepView } from "../share/preview";

type Apps = readonly RemoteAppDescriptor[];

/** The param a row of the command bar opens Remote with. It names a button and never runs it: anything that may open a view can send it. */
export const BUTTON_PARAM = "button";
/** The button that is asked for, or null. "" when what was sent names none. */
export function askedButton(params: unknown): string | null {
  const v = isObj(params) ? params[BUTTON_PARAM] : undefined;
  return v === undefined ? null : typeof v === "string" && /^[A-Za-z0-9._:-]{1,120}$/.test(v) ? v : "";
}

export function findButton(doc: PagesDoc, id: string): { page: ButtonPage; button: PageButton } | null {
  for (const page of doc.pages) { const button = page.buttons.find((b) => b.id === id); if (button) return { page, button }; }
  return null;
}

export interface OwnView { steps: StepView[]; effects: Effect[]; problem: string | null }

const HIDDEN = "Filled in, and not shown: it looks like a password or key";

function ownStep(s: Step, apps: Apps): StepView {
  const now = stepNow(s, apps), app = now.ok ? now.app : apps.find((a) => a.id === s.appId);
  const base = { title: stepTitle(s), appName: app?.name ?? s.appName, app, confirm: null, values: [], asks: [], dropped: [], left: [] };
  if (!now.ok) return { ...base, effects: ["unknown"], missing: now.why };
  if (s.kind === "open" || !now.action) return { ...base, title: `Open ${now.app.name}`, effects: ["none"] };
  const action = now.action, asks = stepAsks(s, action), names = new Map(schemaFields(action.input).map((f) => [f.key, f.title]));
  // What is sent is what is said: a value that is asked for again shows in its form.
  const { values, extra } = filledIn(stepInput(s, action), action.input, isObj(action.input) && isObj(action.input.properties)), shown = values.filter((v) => !asks.includes(v.field.key));
  const secret = new Set(withoutSecrets(s, shown).left);
  return {
    ...base, title: action.title, effects: effectsOf(action), confirm: stepConfirm(now.app, action), asks: asks.map((k) => names.get(k) ?? k),
    values: [...shown.map((v) => ({ title: v.field.title, value: secret.has(v.field.title) ? HIDDEN : showValue(v.value) })), ...extra.map((title) => ({ title, value: "Filled in" }))],
  };
}

export function ownView(b: PageButton, apps: Apps): OwnView {
  const steps = b.steps.map((s) => ownStep(s, apps)), has = new Set(steps.flatMap((s) => s.effects));
  return { steps, effects: EFFECTS.filter((e) => e !== "none" && has.has(e)), problem: steps.find((s) => s.missing)?.missing ?? null };
}

/** Its steps in one line: "Create a note, then Sync notes, then Open Board". */
export const stepsLine = (steps: readonly Pick<StepView, "title">[]): string => steps.map((s) => s.title).join(", then ");
/** Whether a press stops to ask something. */
export const asksFirst = (steps: readonly Pick<StepView, "asks" | "confirm">[]): boolean => steps.some((s) => s.asks.length > 0 || !!s.confirm);
