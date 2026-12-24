// What a person may choose about one placed widget (`widgets[].options` in the manifest, CONTRACT § 3.7 "Choosing what it shows"):
// which board, which note, how many days. Pure functions, no imports. Mini draws the sheet; the answers go to the widget's action as its `input`.
//
// Mirror of the option checks in crates/mini-contract/src/widget_options.rs: same constants, same rules, same messages. Both run
// sdk/js/contract/widget-options.cases.json. Change both together.

/** One thing to choose. `value` is what the action gets, `hint` a few words beside the label ("3 open"). */
export interface WidgetChoice { value: string; label: string; hint?: string }

export type WidgetOptionKind = "choice" | "number" | "switch";
export const WIDGET_OPTION_KINDS: readonly WidgetOptionKind[] = ["choice", "number", "switch"];

/** One row of "Choose what it shows…". A person who leaves it as it is sends nothing: the widget then shows what `default` says. */
export interface WidgetOption {
  /** The key in the widget's `input`. */
  id: string;
  /** The name of the row, one or two words ("Board"). */
  label: string;
  kind: WidgetOptionKind;
  /** `choice`: what is always offered. At least one, for what the widget shows when nothing is chosen ("Every note"). */
  choices?: WidgetChoice[];
  /** `choice`: one of the app's own `none` actions, asked when the sheet opens. It gets the widget's `input` and answers `{choices}`, at most 100, listed after `choices`. */
  from?: string;
  /** What counts when nothing is chosen. A choice: one of `choices`, the first when absent. A number: required. A switch: off when absent. */
  default?: string | number | boolean;
  /** `number`: the least and the most. */
  min?: number;
  max?: number;
}

/** What a widget's data says about the choice it was drawn for (`WidgetData.chosen`). */
export interface WidgetChosen {
  /** What was chosen, for the card's title ("Website"). Never shown at a level where the widget is not shown in full. */
  text?: string;
  /** The `id` of an option whose chosen thing is not there any more: the data is what the default shows, and the card says so. */
  gone?: string;
  /** The `id` of an option that has to be chosen before there is anything to show ("One note"). The card then has a button that opens the sheet. */
  ask?: string;
}

export const WIDGET_OPTIONS_MAX = 4;
export const WIDGET_CHOICES_MAX = 100;
export const WIDGET_CHOICE_VALUE_MAX = 200;
export const WIDGET_CHOICE_LABEL_MAX = 80;
export const WIDGET_OPTION_LABEL_MAX = 40;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const chars = (s: string): number => [...s].length;
const words = (v: unknown, max: number): v is string => typeof v === "string" && !!v.trim() && chars(v) <= max;
const isChoice = (c: unknown): boolean => isObj(c) && typeof c.value === "string" && chars(c.value) <= WIDGET_CHOICE_VALUE_MAX && words(c.label, WIDGET_CHOICE_LABEL_MAX)
  && (c.hint === undefined || c.hint === null || (typeof c.hint === "string" && chars(c.hint) <= WIDGET_CHOICE_LABEL_MAX));

/** The first problem of one option, in words, or null. `sideEffectOf` answers for the app's own actions. */
function optionProblem(o: unknown, seen: Set<string>, sideEffectOf: (action: string) => string | undefined): string | null {
  if (!isObj(o)) return "each option must be an object";
  const id = o.id;
  if (typeof id !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(id)) return "an option's id must be 1-40 letters, digits or _, starting with a letter";
  if (seen.has(id)) return `option ${id} is listed twice`;
  seen.add(id);
  if (!words(o.label, WIDGET_OPTION_LABEL_MAX)) return `option ${id} needs a label of at most ${WIDGET_OPTION_LABEL_MAX} characters`;
  if (!(WIDGET_OPTION_KINDS as readonly unknown[]).includes(o.kind)) return `option ${id}: kind must be choice, number or switch`;
  if (o.kind !== "choice" && (o.choices !== undefined || o.from !== undefined)) return `option ${id}: choices and from only go with a choice`;
  if (o.kind !== "number" && (o.min !== undefined || o.max !== undefined)) return `option ${id}: min and max only go with a number`;
  if (o.kind === "choice") {
    const list = o.choices;
    if (!Array.isArray(list) || !list.length || list.length > WIDGET_CHOICES_MAX) return `option ${id} needs 1 to ${WIDGET_CHOICES_MAX} choices: the first is what it shows when nothing is chosen`;
    if (!list.every(isChoice)) return `option ${id}: each choice needs a value and a label of at most ${WIDGET_CHOICE_LABEL_MAX} characters`;
    const values = list.map((c: WidgetChoice) => c.value);
    if (new Set(values).size !== values.length) return `option ${id}: two choices have the same value`;
    if (o.default !== undefined && !values.includes(o.default as string)) return `option ${id}: default must be one of its choices`;
    if (o.from !== undefined) {
      const side = typeof o.from === "string" ? sideEffectOf(o.from) : undefined;
      if (side === undefined) return `option ${id}: from ${typeof o.from === "string" ? o.from : ""} is not one of this app's actions`;
      if (side !== "none") return `option ${id}: from ${String(o.from)} must have side effect none`;
    }
  } else if (o.kind === "number") {
    if ((o.min !== undefined && !isNum(o.min)) || (o.max !== undefined && !isNum(o.max)) || (isNum(o.min) && isNum(o.max) && o.min > o.max)) return `option ${id}: min and max must be numbers, min not above max`;
    if (!isNum(o.default) || (isNum(o.min) && o.default < o.min) || (isNum(o.max) && o.default > o.max)) return `option ${id} needs a default number from min to max`;
  } else if (o.default !== undefined && typeof o.default !== "boolean") return `option ${id}: default must be true or false`;
  return null;
}

/** Problems with `widgets[].options`. Empty array = fine. `actions` are the manifest's. */
export function widgetOptionProblems(options: unknown, actions: unknown): string[] {
  if (options === undefined) return [];
  if (!Array.isArray(options) || options.length > WIDGET_OPTIONS_MAX) return [`options must be a list of at most ${WIDGET_OPTIONS_MAX}`];
  const side = new Map((Array.isArray(actions) ? actions : []).filter(isObj).map((a) => [a.id, String(a.sideEffect)]));
  const seen = new Set<string>();
  return options.flatMap((o) => { const p = optionProblem(o, seen, (a) => side.get(a)); return p ? [p] : []; });
}

/** What counts for an option when nothing is chosen. */
export const widgetOptionDefault = (o: WidgetOption): string | number | boolean =>
  o.default ?? (o.kind === "switch" ? false : o.kind === "number" ? o.min ?? 0 : o.choices?.[0]?.value ?? "");

/** What an option is set to in a widget's `input`; a value of the wrong kind or out of range counts as nothing chosen. */
export function widgetOptionValue(o: WidgetOption, input: Record<string, unknown> | undefined): string | number | boolean {
  const v = input?.[o.id];
  const good = o.kind === "switch" ? typeof v === "boolean" : o.kind === "number" ? isNum(v) && v >= (o.min ?? -Infinity) && v <= (o.max ?? Infinity) : typeof v === "string";
  return good ? v as string | number | boolean : widgetOptionDefault(o);
}

/**
 * The widget's `input` with one option set. What is at its default is left out, so a widget put back to how it was has the settings it
 * had; the order is the options', so the same choices are always the same settings. Keys that are no option are kept. Nothing left: undefined.
 */
export function withWidgetOption(options: readonly WidgetOption[], input: Record<string, unknown> | undefined, id: string, value: string | number | boolean): Record<string, unknown> | undefined {
  const ids = new Set(options.map((o) => o.id));
  const out: Record<string, unknown> = Object.fromEntries(Object.entries(input ?? {}).filter(([k]) => !ids.has(k)));
  for (const o of options) {
    const v = o.id === id ? value : widgetOptionValue(o, input);
    if (v !== widgetOptionDefault(o)) out[o.id] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** What an answer of `from` says when it has nothing to offer: what makes there be something ("Add a label to a task in Board…"). */
export const WIDGET_NONE_MAX = 160;
export function readWidgetNone(output: unknown): string | undefined {
  const s = isObj(output) && typeof output.none === "string" ? output.none.replace(/\s+/g, " ").trim() : "";
  return s && chars(s) <= WIDGET_NONE_MAX ? s : undefined;
}

/** The choices of an answer of `from`, leniently: what is not a choice, a repeat or past the hundredth is left out, long words are cut. */
export function readWidgetChoices(output: unknown): WidgetChoice[] {
  const list = isObj(output) && Array.isArray(output.choices) ? output.choices : [];
  const seen = new Set<string>(), out: WidgetChoice[] = [];
  const cut = (s: string) => { const one = s.replace(/\s+/g, " ").trim(); return chars(one) > WIDGET_CHOICE_LABEL_MAX ? `${[...one].slice(0, WIDGET_CHOICE_LABEL_MAX - 1).join("").trimEnd()}…` : one; };
  for (const c of list) {
    if (out.length >= WIDGET_CHOICES_MAX) break;
    if (!isObj(c) || typeof c.value !== "string" || chars(c.value) > WIDGET_CHOICE_VALUE_MAX || typeof c.label !== "string" || !c.label.trim() || seen.has(c.value)) continue;
    seen.add(c.value);
    const hint = typeof c.hint === "string" ? cut(c.hint) : "";
    out.push({ value: c.value, label: cut(c.label), ...(hint ? { hint } : {}) });
  }
  return out;
}
