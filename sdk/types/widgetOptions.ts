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
  /**
   * `choice`: one of the app's own `none` actions, asked when the sheet opens. It gets the widget's `input` and answers `{choices}`, at most
   * 100, listed after `choices`. With `more: true` there are others: it is asked again with the typed words in `find` (`WIDGET_FIND_KEY`).
   */
  from?: string;
  /** `choice`, at most one: what is chosen is what the widget is, so its name is the card's title ("Packing for Goa", not "One note · Packing for Goa"). */
  title?: boolean;
  /** What counts when nothing is chosen. A choice: one of `choices`, the first when absent. A number: required. A switch: off when absent. */
  default?: string | number | boolean;
  /** `number`: the least and the most. */
  min?: number;
  max?: number;
}

/** What a widget's data says about the choice it was drawn for (`WidgetData.chosen`). */
export interface WidgetChosen {
  /** What was chosen, for the card's title ("Website"): after the widget's own, or in its place for an option with `title`. Never shown at a level where the widget is not shown in full. */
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
/** The key under which `from` gets what was typed to find a choice. No option may have it as its id. */
export const WIDGET_FIND_KEY = "find";
/** What is typed is cut to this. */
export const WIDGET_FIND_MAX = 100;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const chars = (s: string): number => [...s].length;
const words = (v: unknown, max: number): v is string => typeof v === "string" && !!v.trim() && chars(v) <= max;
const isChoice = (c: unknown): boolean => isObj(c) && typeof c.value === "string" && chars(c.value) <= WIDGET_CHOICE_VALUE_MAX && words(c.label, WIDGET_CHOICE_LABEL_MAX)
  && (c.hint === undefined || c.hint === null || (typeof c.hint === "string" && chars(c.hint) <= WIDGET_CHOICE_LABEL_MAX));

/** Marks in `seen` that an option is the title already; no id can be this. */
const TITLED = " title";

/** The first problem of one option, in words, or null. `sideEffectOf` answers for the app's own actions. */
function optionProblem(o: unknown, seen: Set<string>, sideEffectOf: (action: string) => string | undefined): string | null {
  if (!isObj(o)) return "each option must be an object";
  const id = o.id;
  if (typeof id !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(id)) return "an option's id must be 1-40 letters, digits or _, starting with a letter";
  if (id === WIDGET_FIND_KEY) return `an option's id cannot be ${WIDGET_FIND_KEY}: from gets the typed words there`;
  if (seen.has(id)) return `option ${id} is listed twice`;
  seen.add(id);
  if (!words(o.label, WIDGET_OPTION_LABEL_MAX)) return `option ${id} needs a label of at most ${WIDGET_OPTION_LABEL_MAX} characters`;
  if (!(WIDGET_OPTION_KINDS as readonly unknown[]).includes(o.kind)) return `option ${id}: kind must be choice, number or switch`;
  if (o.kind !== "choice" && (o.choices !== undefined || o.from !== undefined)) return `option ${id}: choices and from only go with a choice`;
  if (o.kind !== "number" && (o.min !== undefined || o.max !== undefined)) return `option ${id}: min and max only go with a number`;
  if (o.title !== undefined && typeof o.title !== "boolean") return `option ${id}: title must be true or false`;
  if (o.title === true && o.kind !== "choice") return `option ${id}: title only goes with a choice`;
  if (o.title === true && seen.has(TITLED)) return `option ${id}: only one option can be the title`;
  if (o.title === true) seen.add(TITLED);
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

/**
 * What a card is called, in two parts: the widget's own name, and what was chosen (`chosen.text` of its data, only where the widget is
 * shown in full). For an option with `title` the choice is the whole name. `said` is both in one line.
 */
export function widgetTitleParts(options: readonly WidgetOption[], title: string, text: string | undefined): { name?: string; choice?: string; said: string } {
  const one = text?.replace(/\s+/g, " ").trim(), choice = !one ? "" : chars(one) > WIDGET_TITLE_MAX ? `${[...one].slice(0, WIDGET_TITLE_MAX - 1).join("").trimEnd()}…` : one;
  if (!choice) return { name: title, said: title };
  return options.some((o) => o.title === true) ? { choice, said: choice } : { name: title, choice, said: `${title} · ${choice}` };
}
/** Most of a choice that stands in a title. */
const WIDGET_TITLE_MAX = 60;

const small = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
/**
 * What a card says about its choice, and the words of the button that opens the sheet: the chosen thing is not there any more (it shows
 * its default, or has nothing to show), or nothing is chosen yet, where the widget's own sentence says so and only the button is added.
 */
export function widgetChoiceNote(options: readonly WidgetOption[], chosen: WidgetChosen | null | undefined): { text?: string; button: string } | null {
  const find = (id: string | undefined) => (id ? options.find((o) => o.id === id) : undefined);
  const gone = find(chosen?.gone), ask = find(chosen?.ask);
  if (gone) {
    const shows = ask ? undefined : gone.choices?.find((c) => c.value === widgetOptionDefault(gone))?.label;
    return { text: `That ${small(gone.label)} is not here.${shows ? ` Showing: ${shows}.` : ""}`, button: ask ? "Choose another" : "Choose" };
  }
  return ask ? { button: `Choose ${/^[aeiou]/i.test(ask.label) ? "an" : "a"} ${small(ask.label)}` } : null;
}

/** Whether an answer of `from` leaves some out, so what is typed is asked for as well. */
export const readWidgetMore = (output: unknown): boolean => isObj(output) && output.more === true;

/** Words to compare: small letters, no accents. */
const plain = (s: string): string => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
/** The choices that have every typed word in their name or hint, those whose name begins with what was typed first, else in the order they came. */
export function findWidgetChoices(list: readonly WidgetChoice[], typed: string): WidgetChoice[] {
  const q = plain(typed).trim(), parts = q.split(/\s+/).filter(Boolean);
  if (!parts.length) return [...list];
  const hits = list.filter((c) => { const s = plain(`${c.label} ${c.hint ?? ""}`); return parts.every((p) => s.includes(p)); });
  const begins = (c: WidgetChoice) => plain(c.label).startsWith(q);
  return [...hits.filter(begins), ...hits.filter((c) => !begins(c))];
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
