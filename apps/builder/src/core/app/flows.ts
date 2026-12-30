// Everyday use of a made app: adding something, finding it again after reopening, changing it, searching for it, removing it and
// bringing it back. The smoke run (smoke.ts) presses every button and looks for errors; an app can pass that and still not do the
// one thing it is for. This run uses the app the way a person does on their first afternoon, and compares what happened with what
// has to happen in any app that keeps a list.
//
// The app's words are its own, so the run goes by what a person would go by: the main button, the form it opens, the row with the
// new name in it. What it cannot find is "none", never a fault: a timer has nothing to add, and an app in another language may name
// its buttons in words this run does not know. Only a step that was taken and came out wrong is a fault.
//
// Like the smoke run it is a quality signal and not a security gate: the report comes from the app's own realm.
import type { SmokeProblem } from "./engine";

export const EVERYDAY_PASS = "Everyday use";
/** The steps in the order they are tried. */
export const EVERYDAY_STEPS = ["add", "keep", "edit", "search", "remove", "undo"] as const;
export type EverydayStep = (typeof EVERYDAY_STEPS)[number];
/**
 * `works` and `broken` are what the run saw. `none`: the app has no such thing, or the run did not recognise it. `unclear`: the step
 * was begun and the app asked for something the run cannot give (a file, a second screen, a value it refused).
 */
export type EverydayState = "works" | "broken" | "none" | "unclear";
export interface EverydayFinding {
  step: EverydayStep;
  state: EverydayState;
  /** What was seen, in a few words: the button pressed, what stayed on the page. */
  note?: string;
}
export interface EverydayReport {
  findings: EverydayFinding[];
  /** The name the run gave what it added, when it was added and saved. The second frame looks for it. */
  mark?: string;
  /** Buttons that changed nothing at all when pressed. */
  idle: string[];
}
/** What the frame does: use the app from its first launch, or open it again with what was saved and look for `mark`. */
export type EverydayMode = { kind: "use" } | { kind: "kept"; mark: string };

export interface EverydayConfig {
  channel: string;
  mode: EverydayMode;
  settleMs: number;
  stepMs: number;
  /** Longest wait for something to show, gone or be saved. Search boxes often wait a moment before they filter. */
  showMs: number;
  maxValue: number;
  /** What the page's own language calls the usual buttons, beside the English word for each (words.ts `actionWords`). Absent: English. */
  words?: ReadonlyArray<readonly [string, readonly string[]]>;
}

/** Names no app has in its sample content, short enough for a short field. The second is what the first is changed to. */
const MARKS = { first: "Quokka 7", second: "Wombat 5" } as const;

/** Checks and trims the everyday part of a report. It comes from the app's realm, so nothing in it is trusted. */
export function readEveryday(data: unknown): EverydayReport | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { findings, mark, idle } = data as Record<string, unknown>;
  const states: readonly unknown[] = ["works", "broken", "none", "unclear"];
  const seen = new Map<EverydayStep, EverydayFinding>();
  for (const raw of Array.isArray(findings) ? findings.slice(0, 20) : []) {
    if (typeof raw !== "object" || raw === null) continue;
    const { step, state, note } = raw as Record<string, unknown>;
    const known = EVERYDAY_STEPS.find((s) => s === step);
    if (!known || !states.includes(state) || seen.has(known)) continue;
    seen.set(known, { step: known, state: state as EverydayState, ...(typeof note === "string" && note ? { note: note.slice(0, 160) } : {}) });
  }
  return {
    findings: EVERYDAY_STEPS.flatMap((step) => seen.get(step) ?? []),
    ...(mark === MARKS.first ? { mark: MARKS.first } : {}),
    idle: (Array.isArray(idle) ? idle : []).filter((v): v is string => typeof v === "string").slice(0, 10).map((v) => v.slice(0, 60)),
  };
}

/** What each fault means for whoever repairs the app: what was done, what came of it and where to look. */
const FAULTS: Readonly<Record<EverydayStep, string>> = {
  add: "Adding something does not work: the form was filled in and saved, and the new item never showed up. Trace the submit handler from reading the fields to saving the record to drawing the list, and fix the step that drops it.",
  keep: "What a person adds is lost when the app is opened again. Save every change with save() or the table's add/update, and draw the list from what was saved.",
  edit: "Changing an item does not work: its form was opened, the name was changed and saved, and the page did not show the new name. Write the change to the record that was opened (by id) and draw again.",
  search: "The search box does not work. Typing must narrow the list to items whose words hold what was typed, ignoring case, and clearing the box must bring all of them back.",
  remove: "Removing an item does not work: Remove was pressed and the item is still there. Take the record out by id, save and draw again.",
  undo: "Removing can't be taken back. Removing an item must show undoToast(text, undo), and Undo must put the same record back where it was.",
};
export const everydayCode = (step: EverydayStep): `everyday.${EverydayStep}` => `everyday.${step}`;
/** An error the app hit while it was being used, which its first runs did not show. */
export const EVERYDAY_ERROR = "everyday.error";
/** An error the app hits with records of the person's own in it: what its examples have filled in may be empty there. */
export const OWN_ERROR = "everyday.own";
export const EVERYDAY_CODES: ReadonlySet<string> = new Set([...EVERYDAY_STEPS.map(everydayCode), EVERYDAY_ERROR, OWN_ERROR]);

/** The faults as problems for the engine. Warnings: the app runs, so what it does right stays usable while these are fixed. */
export function everydayProblems(report: EverydayReport): SmokeProblem[] {
  return report.findings
    .filter((f) => f.state === "broken")
    .map((f) => ({ code: everydayCode(f.step), severity: "warn", message: `${FAULTS[f.step]}${f.note ? ` Seen: ${f.note}.` : ""}` }));
}

const STEP_WORDS: Readonly<Record<EverydayStep, string>> = {
  add: "add",
  keep: "keep after reopening",
  edit: "change",
  search: "search",
  remove: "remove",
  undo: "undo",
};
/** One line for the list of checks: what worked and what did not. */
export function everydayLine(report: EverydayReport): string {
  const of = (state: EverydayState) => report.findings.filter((f) => f.state === state).map((f) => STEP_WORDS[f.step]);
  const works = of("works");
  const broken = of("broken");
  if (works.length === 0 && broken.length === 0) return "Nothing to add or change was found, so there was no list to try.";
  return [works.length ? `Works: ${works.join(", ")}.` : "", broken.length ? `Does not work: ${broken.join(", ")}.` : ""].filter(Boolean).join(" ");
}

/**
 * The report of both frames. `kept` is what the second frame saw: whether the added item was there again. A frame that did not
 * finish says nothing about the app.
 */
export function withKept(use: EverydayReport, kept: EverydayReport | undefined): EverydayReport {
  const keep = kept?.findings.find((f) => f.step === "keep");
  if (!keep) return use;
  const rest = use.findings.filter((f) => f.step !== "keep");
  return { ...use, findings: EVERYDAY_STEPS.flatMap((step) => (step === "keep" ? keep : rest.find((f) => f.step === step)) ?? []) };
}

/** The script of the frame, called with the window, the app's store and this run's settings. */
export const everydayScript = (cfg: EverydayConfig): string => `function(w,s){(${everydayInFrame.toString()})(w,s,${JSON.stringify({ ...cfg, marks: MARKS })})}`;

/**
 * Serialised into the frame: runs in the app's realm, after the runtime and before the app's script. It uses nothing from this
 * module.
 */
function everydayInFrame(
  win: Window & typeof globalThis & { __mb?: unknown },
  store: { dump(): Record<string, unknown> },
  cfg: EverydayConfig & { marks: typeof MARKS },
) {
  type Control = HTMLElement & { disabled?: boolean; value?: string; type?: string };
  type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  const doc = win.document;
  type App = { table(name: string): { all(): Array<Record<string, unknown>> } };
  const mb = win.__mb as { flush(): Promise<void>; errors: Array<{ message: string; line: number | null; trigger?: string }>; plug?(surface: (host: unknown, local: unknown, fail: unknown, mini: () => App) => object): void };
  let mini: (() => App) | undefined;
  mb.plug?.((_host, _local, _fail, given) => { mini = given; return {}; });
  let asked = false;
  win.confirm = () => {
    asked = true;
    return true;
  };
  win.alert = () => undefined;
  win.prompt = () => null;
  win.print = () => undefined;

  const ADD = /^\W*(?:add|new|create|log|record|plus)\b|^\s*[+＋]/i;
  // A game, a countdown and sample content are started or loaded, not added to.
  const NOT_ADD = /\b(?:game|round|sample|example|demo|import|timer|quiz|filter|column|tag|category)\b/i;
  const SAVE = /^\W*(?:save|add|create|done|ok|okay|log|record|submit|update|apply)\b|^\s*[+＋]/i;
  const LEAVE = /^\W*(?:cancel|close|back|discard|delete|remove|clear|reset|×|✕|x)\b|^\s*[×✕]/i;
  const EDIT = /\b(?:edit|rename|change|modify)\b/i;
  const REMOVE = /\b(?:delete|remove|trash|bin|discard)\b/i;
  const MORE = /\b(?:more|menu|options|actions)\b|^\s*[⋯⋮…]\s*$/i;
  const MANY = /\b(?:all|everything|examples?|samples?)\b/i;
  const SEARCH = /\b(?:search|find|filter)\b/i;
  const NUMBER = /\b(?:amount|price|cost|qty|quantity|how (?:many|much|long|far)|minutes?|hours?|rate|total|age|weight|calories|reps|sets|distance|duration|score|budget|percent)\b/i;
  const TEXTS = ["text", "search", ""];

  const wait = (ms: number) => new Promise<void>((resolve) => win.setTimeout(resolve, ms));
  const until = async (test: () => boolean) => {
    for (let waited = 0; ; waited += 40) {
      if (test()) return true;
      if (waited >= cfg.showMs) return false;
      await wait(Math.min(40, Math.max(1, cfg.showMs)));
    }
  };
  /** On its way in. A browser may stand still in a frame that nobody sees, and then a message that fades in never gets past its first moment. */
  const fadesIn = (el: Element) => (el.getAnimations?.() ?? []).some((a) => Number((a.effect as KeyframeEffect | null)?.getKeyframes?.().at(-1)?.opacity) > 0);
  const shown = (el: Element) => {
    if (el.closest("[data-mini-jobs]") || el.closest("dialog:not([open])") || (el.closest("details:not([open])") && !el.closest("summary"))) return false;
    for (let n: Element | null = el; n; n = n.parentElement) {
      const cs = win.getComputedStyle(n);
      if ((n as HTMLElement).hidden || cs.display === "none" || (Number.parseFloat(cs.opacity) === 0 && !fadesIn(n))) return false;
    }
    return win.getComputedStyle(el).visibility !== "hidden";
  };
  const tidy = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const name = (el: Element) => tidy(el.getAttribute("aria-label") || el.textContent || (el as Control).value || el.getAttribute("title")).slice(0, 60);
  // A button in the app's language is read as the English word for what it does: "Speichern" as "save Speichern".
  const read = (words: string) => {
    const low = words.toLowerCase(), says = cfg.words?.find(([, list]) => list.some((w) => low.includes(w)));
    return says ? `${says[0]} ${words}` : words;
  };
  const named = (el: Element, re: RegExp) => [el.textContent, el.getAttribute("aria-label"), el.getAttribute("title"), el.tagName === "INPUT" ? (el as Control).value : ""].some((v) => tidy(v) !== "" && (re.test(tidy(v)) || re.test(read(tidy(v)))));
  /** What is in front: the open dialog, else the page. */
  const front = (): Element => {
    const open = Array.from(doc.querySelectorAll("dialog[open], [role=dialog], [aria-modal=true]")).filter(shown);
    return open[open.length - 1] ?? doc.body;
  };
  const inDialog = (el: Element) => el !== doc.body && el.matches("dialog, [role=dialog], [aria-modal=true]");
  const buttons = (root: Element) =>
    (Array.from(root.querySelectorAll("button, input[type=button], input[type=submit], [role=button], [role=menuitem], summary, a[href]")) as Control[]).filter((el) => !el.disabled && shown(el));
  const fieldsIn = (root: Element) =>
    (Array.from(root.querySelectorAll("input, textarea, select")) as Field[]).filter((el) => !el.disabled && !(el as HTMLInputElement).readOnly && el.type !== "hidden" && shown(el));
  const isText = (el: Field) => el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && TEXTS.includes(el.type));
  const about = (el: Field) => [el.getAttribute("aria-label"), el.getAttribute("placeholder"), el.getAttribute("name"), el.id, ...Array.from(el.labels ?? []).map((l) => l.textContent)].map(tidy).join(" ");
  const isSearch = (el: Field) => el.type === "search" || (isText(el) && SEARCH.test([el.getAttribute("aria-label"), el.getAttribute("placeholder"), el.id].map(tidy).join(" ")));
  const put = (el: Field | HTMLInputElement, value: string) => {
    el.value = value;
    el.dispatchEvent(new win.Event("input", { bubbles: true }));
    el.dispatchEvent(new win.Event("change", { bubbles: true }));
  };
  const enter = (el: Field) => {
    const init = { key: "Enter", code: "Enter", bubbles: true, cancelable: true };
    const go = el.dispatchEvent(new win.KeyboardEvent("keydown", init));
    el.dispatchEvent(new win.KeyboardEvent("keyup", init));
    if (go && el.form && el.tagName === "INPUT") el.form.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
  };
  let last = "";
  const press = async (el: Control) => {
    last = name(el);
    el.click();
    await wait(cfg.stepMs);
    await mb.flush();
  };
  const stored = (text: string) => JSON.stringify(store.dump()).includes(text);
  /** The app's tables (records.ts), with the field that names a record. None: the app keeps things in a way of its own. */
  const tables = (): Array<{ title: string; rows: Array<Record<string, unknown>> }> => {
    try {
      const said = JSON.parse(doc.querySelector("script[data-mini-tables]")?.textContent ?? "{}") as Record<string, { title?: string }>;
      return Object.keys(said).map((t) => ({ title: said[t].title ?? "", rows: (mini as () => App)().table(t).all() }));
    } catch {
      return [];
    }
  };
  /** It was put with the examples, where nothing is kept: a part added to an example is one too, and the app says so. */
  const triedOut = (text: string) => tables().some((t) => t.rows.some((r) => r.demo === true && JSON.stringify(r).includes(text)));
  /** Saved by now, or in a moment: an app that saves while a person types waits for a pause first. */
  const keeps = async (text: string) => {
    await mb.flush();
    return until(() => stored(text));
  };

  const pageText = () => tidy((doc.body as HTMLElement).innerText ?? doc.body.textContent);
  /** A message that comes and goes is not the list: "Removed Quokka 7". */
  const passing = (el: Element) => el.closest("[role=status], [role=alert], [aria-live]:not([aria-live=off]), .toast, .undo, output") !== null;
  /** The innermost elements that show `text`, fields that hold it aside. */
  const places = (text: string, root: Element = doc.body) => {
    const out: Element[] = [];
    for (const el of Array.from(root.querySelectorAll("*"))) {
      if (el.closest("script, style, template, select, datalist") || !(el.textContent ?? "").includes(text)) continue;
      if (Array.from(el.children).some((c) => (c.textContent ?? "").includes(text)) || !shown(el) || passing(el)) continue;
      out.push(el);
    }
    return out;
  };
  /** The fields this run typed a name into: a form that kept its words has not added anything. */
  const typed = new Set<Element>();
  const holding = (text: string) => (Array.from(doc.querySelectorAll("input, textarea, [contenteditable=true], [contenteditable='']")) as Array<HTMLElement & { value?: string }>).find(
    (el) => shown(el) && tidy(el.value ?? el.textContent) === text && !isSearch(el as unknown as Field),
  );
  const visible = (text: string) => places(text).length > 0 || (!inDialog(front()) && Array.from(doc.querySelectorAll("input, textarea")).some((el) => shown(el) && (el as HTMLInputElement).value === text && !typed.has(el) && !isSearch(el as Field)));
  /** The other views of the app: a new item may belong to one that is not open. */
  const tabs = () =>
    (Array.from(doc.querySelectorAll("[role=tab], [role=tablist] button, nav button, nav a[href^='#'], .tabs button, [data-view], .mk-pick button")) as Control[])
      .filter((el, i, all) => all.indexOf(el) === i && !el.disabled && shown(el) && !ADD.test(tidy(el.textContent)))
      .slice(0, 8);
  const lookFor = async (text: string) => {
    if (await until(() => visible(text))) return true;
    if (inDialog(front())) return false;
    for (const tab of tabs()) {
      if (!tab.isConnected) continue;
      await press(tab);
      if (visible(text)) return true;
    }
    return false;
  };

  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const sensible = (el: Field): string | null => {
    const f = el as HTMLInputElement;
    switch (el.type) {
      case "number": {
        const min = f.min === "" ? 1 : Number(f.min);
        const max = f.max === "" ? Number.POSITIVE_INFINITY : Number(f.max);
        return String(Math.min(max, Math.max(min, 3)));
      }
      case "date":
        return today();
      case "time":
        return "09:30";
      case "datetime-local":
        return `${today()}T09:30`;
      case "month":
        return today().slice(0, 7);
      case "email":
        return "sam@example.com";
      case "url":
        return "https://example.com/";
      case "tel":
        return "5550100";
      default:
        if (!isText(el)) return null;
        return /decimal|numeric/.test(f.inputMode) || NUMBER.test(about(el)) ? "12" : "Test";
    }
  };
  /** The fields this run filled besides the name: when the form says no, they are what a person would leave out. */
  const extras = new Set<Field>();
  /** A field that offers what is there already (a client, a room): one of those is picked, as a made-up name may be refused. */
  const pick = (el: Field) => {
    const f = el as HTMLInputElement;
    const known = Array.from(f.list?.options ?? []).find((o) => o.value !== "");
    if (known) {
      put(f, known.value);
      return true;
    }
    if (f.getAttribute("role") !== "combobox") return false;
    const list = () => doc.getElementById(f.getAttribute("aria-controls") ?? f.getAttribute("aria-owns") ?? "") ?? f.parentElement;
    f.focus();
    for (const words of ["", "a", "Test"]) {
      put(f, words);
      const option = Array.from(list()?.querySelectorAll<HTMLElement>("[role=option]") ?? []).find(shown);
      if (!option) continue;
      option.click();
      return true;
    }
    return true;
  };
  /** Fills a form as a person would, with `mark` as the name of the thing. False when it asks for something this run cannot give. */
  const complete = (fields: Field[], mark: string): "named" | "unnamed" | "stuck" => {
    const texts = fields.filter((el) => isText(el) && !isSearch(el) && !/decimal|numeric/.test((el as HTMLInputElement).inputMode) && !NUMBER.test(about(el)));
    const long = (el: Field) => (el as HTMLInputElement).maxLength < 0 || (el as HTMLInputElement).maxLength >= mark.length;
    // A name is asked for in a line, notes in a box: a box holds the mark only when there is no line.
    const main = texts.find((el) => el.tagName === "INPUT" && long(el) && el.required) ?? texts.find((el) => el.tagName === "INPUT" && long(el)) ?? texts.find(long);
    if (main) {
      put(main, mark);
      typed.add(main);
    }
    for (const el of fields) {
      const f = el as HTMLInputElement;
      if (el === main || isSearch(el)) continue;
      if (f.type === "file") {
        if (f.required) return "stuck";
        continue;
      }
      if (f.type === "checkbox") {
        if (f.required && !f.checked) f.click();
        continue;
      }
      if (f.type === "radio") {
        const group = f.name ? fields.filter((o) => o.type === "radio" && o.getAttribute("name") === f.name) : [f];
        if (!group.some((o) => (o as HTMLInputElement).checked)) f.click();
        continue;
      }
      if (el.value !== "") continue;
      if (el.tagName === "SELECT") {
        const option = Array.from((el as HTMLSelectElement).options).find((o) => o.value !== "" && !o.disabled);
        if (option) put(el, option.value);
        continue;
      }
      if (pick(el)) continue;
      const value = sensible(el);
      if (value === null) continue;
      put(el, value);
      extras.add(el);
    }
    return main ? "named" : "unnamed";
  };
  /** The button that saves what is in `scope`. */
  const saver = (scope: Element, form: HTMLFormElement | null) => {
    const all = buttons(scope).filter((el) => !named(el, LEAVE));
    const own = form ? all.filter((el) => (el as unknown as HTMLButtonElement).form === form || form.contains(el)) : [];
    const submits = own.filter((el) => el.type === "submit");
    return submits.find((el) => el.matches(".primary")) ?? submits[submits.length - 1] ?? all.find((el) => named(el, SAVE) && el.matches(".primary")) ?? all.find((el) => named(el, SAVE)) ?? all.find((el) => el.matches(".primary"));
  };
  /** What the form says is wrong with what was put in, if it says so. */
  const refusal = (scope: Element) => {
    if (Array.from(scope.querySelectorAll("input, select, textarea")).some((el) => shown(el) && ((el as HTMLInputElement).validity?.valid === false || el.getAttribute("aria-invalid") === "true"))) return "the form asks for something else";
    const said = Array.from(scope.querySelectorAll("[role=alert], .form-error, .error, [aria-live]")).find((el) => shown(el) && tidy(el.textContent) !== "");
    return said ? `the form said "${tidy(said.textContent).slice(0, 80)}"` : undefined;
  };
  /** Takes out what this run made up and the form will not have. False when there is nothing to take out. */
  const lessen = (scope: Element) => {
    const ours = fieldsIn(scope).filter((el) => extras.has(el) && !el.required && el.value !== "");
    const wrong = ours.filter((el) => el.getAttribute("aria-invalid") === "true");
    for (const el of wrong.length ? wrong : ours) put(el, "");
    return ours.length > 0;
  };
  /** A small form in the page is the nearest box that holds both the button and a field to type in. */
  const around = (el: Element) => {
    if ((el as unknown as HTMLButtonElement).form) return (el as unknown as HTMLButtonElement).form as Element;
    let n: Element | null = el.parentElement;
    // A field in a form that this button is not in belongs to that form: the page's own New stands beside it at the top of the app.
    for (let up = 0; n && n !== doc.body && up < 2; up++, n = n.parentElement) if (fieldsIn(n).some((f) => isText(f) && !isSearch(f) && f.value === "" && (!f.form || f.form.contains(el)))) return n;
    return null;
  };

  type Finding = { step: string; state: string; note?: string };
  const findings: Finding[] = [];
  const found = (step: string, state: string, words?: string): Finding => ({ step, state, ...(words ? { note: words } : {}) });
  const note = (step: string, state: string, words?: string) => {
    findings.push(found(step, state, words));
    return state;
  };
  let saved: Record<string, unknown> | undefined;
  let mark: string | undefined;

  /** Closes what is in front, so the next step starts on the page. */
  const goBack = async () => {
    for (let i = 0; i < 3 && inDialog(front()); i++) {
      const el = front();
      const out = buttons(el).find((b) => named(b, /^\W*(?:cancel|close|done|back)\b|^\s*[×✕]/i));
      if (out) await press(out);
      if (front() === el && el.tagName === "DIALOG") (el as HTMLDialogElement).close();
      else if (front() === el) return;
      await wait(cfg.stepMs);
    }
  };

  /** Adding may be on a view of its own, behind a tab. */
  const addSomewhere = async () => {
    let got = await add();
    for (const tab of got.state === "none" ? tabs().slice(0, 5) : []) {
      if (!tab.isConnected) continue;
      await press(tab);
      const here = await add();
      if (here.state !== "none") got = here;
      if (got.state === "works" || got.state === "broken") break;
    }
    findings.unshift(got);
    return got.state;
  };
  const add = async (): Promise<Finding> => {
    const text = cfg.marks.first;
    const all = buttons(doc.body);
    // Mini hides a button that says what it adds from whoever may not add that, so such a button adds, whatever its words are.
    const byWords = all.filter((el) => (named(el, ADD) || el.getAttribute("data-mini-needs")?.startsWith("add ")) && !named(el, NOT_ADD));
    const main = all.filter((el) => el.matches(".primary") && !byWords.includes(el) && !named(el, NOT_ADD) && !named(el, LEAVE));
    const ways = [...byWords.filter((el) => el.matches(".primary")), ...byWords.filter((el) => !el.matches(".primary")), ...main].slice(0, 5);
    let unclear = "";
    for (const way of ways) {
      if (!way.isConnected || !shown(way)) continue;
      const before = new Set<Element>(fieldsIn(doc.body));
      const kept = JSON.stringify(store.dump());
      const label = name(way);
      let scope: Element | null = null;
      let form: HTMLFormElement | null = null;
      const near = around(way);
      if (near && fieldsIn(near).some((f) => isText(f) && !isSearch(f))) {
        // The form is on the page already, and this is its button.
        scope = near;
        form = near.tagName === "FORM" ? (near as HTMLFormElement) : null;
      } else {
        await press(way);
        await until(() => inDialog(front()) || fieldsIn(doc.body).some((f) => !before.has(f)));
        const open = front();
        const fresh = fieldsIn(open).filter((f) => inDialog(open) || !before.has(f));
        if (fresh.length === 0) {
          if (inDialog(open)) await goBack();
          else if (JSON.stringify(store.dump()) !== kept) unclear = `"${label}" changed what is saved without asking for a name`;
          continue;
        }
        form = fresh.find((f) => f.form)?.form ?? null;
        scope = inDialog(open) ? open : form ?? around(fresh[0]) ?? doc.body;
      }
      const fields = fieldsIn(form ?? scope);
      const how = complete(fields, text);
      if (how === "stuck") {
        unclear = `"${label}" asks for a file`;
        await goBack();
        continue;
      }
      const save = near === scope && !form ? way : saver(scope, form) ?? (near ? way : undefined);
      const held = JSON.stringify(store.dump());
      const read = pageText();
      const main = fields.find((f) => f.value === text);
      const asked = tidy(scope.textContent);
      const send = async () => {
        if (save) await press(save);
        else if (main) enter(main);
        await until(() => JSON.stringify(store.dump()) !== held && !scope?.matches("dialog[open]"));
      };
      await send();
      if (!stored(text) && scope.isConnected && refusal(scope) && lessen(scope)) await send();
      /** The form is still up with the name in it, and says something it did not say before. */
      const stays = () => scope?.isConnected === true && inDialog(scope) && front() === scope && main !== undefined && shown(main) && main.value === text && !stored(text);
      await mb.flush();
      // One thing leads to another: a person first, then their time off. Each further form is filled in and saved the same way.
      for (let more = 0; more < 3 && inDialog(front()) && !fieldsIn(front()).every((f) => fields.includes(f)) && !refusal(front()); more++) {
        scope = front();
        const asks = fieldsIn(scope);
        if (complete(asks, text) === "stuck") break;
        fields.push(...asks);
        const on = saver(scope, asks.find((f) => f.form)?.form ?? null) ?? buttons(scope).find((el) => named(el, /^\W*(?:next|continue)\b/i));
        if (!on) break;
        await press(on);
        await until(() => !scope?.matches("dialog[open]"));
      }
      const said = scope.isConnected ? refusal(scope) : undefined;
      if (said && inDialog(front())) {
        unclear = said;
        await goBack();
        continue;
      }
      if (how === "unnamed") {
        // Nothing to look for by name: that it was saved is all there is to see.
        if (JSON.stringify(store.dump()) !== held) return found("add", "works", `"${label}" saved what was put in`);
        unclear = `"${label}" asks for no name`;
        await goBack();
        continue;
      }
      if (inDialog(front()) && !stored(text) && fieldsIn(front()).some((f) => !fields.includes(f))) {
        unclear = `"${label}" goes on to another step`;
        await goBack();
        continue;
      }
      if (stays() && tidy(scope.textContent) !== asked) {
        unclear = `after "${name(save ?? way)}" the form stayed open and said something else`;
        await goBack();
        continue;
      }
      if (!stays() && (await lookFor(text))) {
        if (triedOut(text)) {
          unclear = `"${label}" put it with the examples, which go`;
          continue;
        }
        if (await keeps(text)) mark = text;
        else if (!byWords.includes(way)) {
          // A main button that does not say Add may be about something else, such as a count of an example.
          unclear = `"${label}" showed the name but may not add anything`;
          continue;
        }
        saved = store.dump();
        if (!mark) note("keep", "broken", "the new item is on the page but was not saved");
        return found("add", "works", `"${label}"`);
      }
      const words = save ? `"${label}", then "${name(save) || label}"` : `"${label}"`;
      await goBack();
      if (await keeps(text)) return found("add", "broken", `after ${words} the item was saved but shows on none of the app's views`);
      // A button beside a field may be about something else; a form that was sent is meant to add.
      if (said || (!form && !scope.matches("dialog, [role=dialog], [aria-modal=true]"))) {
        unclear = said ?? `after ${words} nothing with that name was added`;
        continue;
      }
      // Something else came of it, such as a line that says what is missing in words this run does not know.
      if (pageText() !== read && !inDialog(scope)) {
        unclear = `after ${words} the page changed, without what was added`;
        continue;
      }
      return found("add", "broken", `after ${words} nothing was added`);
    }
    return found("add", unclear ? "unclear" : "none", unclear || undefined);
  };

  let current = cfg.marks.first as string;
  /** The button that says `want` in one of the menus in front (the item's own page has More, too). Menus of other rows are left alone. */
  const inMenus = async (want: RegExp) => {
    const menus = buttons(front()).filter((b) => (named(b, MORE) || b.getAttribute("aria-haspopup") === "menu") && b.tagName !== "SUMMARY");
    const own = menus.filter((b) => {
      const row = b.closest("li, tr, article, [role=listitem], [role=row], [data-id], .card, .row, .item");
      return !row || (row.textContent ?? "").includes(current);
    });
    for (const more of own.reverse().slice(0, 4)) {
      if (!more.isConnected || !shown(more)) continue;
      const before = new Set(buttons(doc.body));
      await press(more);
      const hit = buttons(doc.body).find((b) => !before.has(b) && named(b, want) && !MANY.test(name(b)));
      if (hit) return hit;
      if (more.isConnected && more.getAttribute("aria-expanded") === "true") await press(more);
    }
    return undefined;
  };

  /** Of several such buttons the one that stands closest to the item's name: the page's own Change is not the item's. */
  const nearest = (text: string, some: Control[]) => {
    if (some.length < 2) return some[0];
    const far = (b: Control) => Math.min(...places(text, front()).map((el) => { let up = 0; for (let n: Element | null = el; n && !n.contains(b); n = n.parentElement) up++; return up; }));
    return some.map((b) => ({ b, far: far(b) })).reduce((a, x) => (x.far < a.far ? x : a)).b;
  };
  /** The row, card or line an item is drawn in. */
  const rowOf = (text: string) => {
    const at = places(text, front());
    const el = at.find((n) => n.closest("li, tr, article, [role=listitem], [role=row], [data-id], .card, .row, .item")) ?? at[0];
    if (!el) return null;
    const box = el.closest("li, tr, article, [role=listitem], [role=row], [data-id], .card, .row, .item");
    if (box && box !== doc.body) return { el, box };
    let n = el;
    for (let up = 0; up < 3 && n.parentElement && n.parentElement !== doc.body && buttons(n).length === 0; up++) n = n.parentElement;
    return { el, box: n };
  };
  /** Opens the item: by its own Edit button, its name, the row itself, or a menu in the row. Stops when `there` says so. */
  const open = async (text: string, there: () => boolean, edits = false) => {
    if (there()) return true;
    const steps: Array<(row: { el: Element; box: Element }) => Control | undefined> = [
      ({ box }) => buttons(box).find((b) => named(b, EDIT)),
      ({ el }) => (el.closest("button, a[href], [role=button], summary") as Control | null) ?? undefined,
      ({ el }) => el as Control,
      ({ box }) => box as Control,
      ({ box }) => buttons(box).find((b) => named(b, MORE)),
    ];
    for (const step of steps) {
      const row = rowOf(text);
      if (!row) return there();
      const el = step(row);
      if (!el) continue;
      await press(el);
      if (there()) return true;
      // A detail view or a menu opened, with its own way in.
      const next = step === steps[0] ? undefined : (nearest(text, buttons(front()).filter((b) => named(b, EDIT) && b !== el)) ?? (edits ? await inMenus(EDIT) : undefined));
      if (next) {
        await press(next);
        if (there()) return true;
      }
      if (inDialog(front())) await goBack();
    }
    return false;
  };

  const edit = async () => {
    typed.clear();
    const next = cfg.marks.second;
    if (!(await open(current, () => holding(current) !== undefined, true))) return note("edit", "none");
    const field = holding(current) as Field & HTMLElement;
    const scope = inDialog(front()) ? front() : field.form ?? around(field) ?? doc.body;
    if (field.isContentEditable && field.value === undefined) {
      field.textContent = next;
      field.dispatchEvent(new win.Event("input", { bubbles: true }));
    } else put(field, next);
    const form = field.form ?? null;
    const save = form || inDialog(scope) ? saver(scope, form) : undefined;
    if (save) await press(save);
    else {
      enter(field);
      field.dispatchEvent(new win.FocusEvent("blur"));
      field.dispatchEvent(new win.FocusEvent("focusout", { bubbles: true }));
      await wait(cfg.stepMs);
    }
    await until(() => stored(next) && visible(next));
    await mb.flush();
    const said = scope.isConnected && inDialog(front()) ? refusal(scope) : undefined;
    await goBack();
    if (said) return note("edit", "unclear", said);
    if (await lookFor(next)) {
      current = next;
      return (await keeps(next)) ? note("edit", "works") : note("edit", "broken", "the new name shows but was not saved");
    }
    if (stored(next)) current = next;
    return note("edit", "broken", save ? `after "${name(save) || last}" the page still shows the old name` : "the page still shows the old name");
  };

  /** Types words no item has, then the words of one that was there. A box may be there only when there is enough to search. */
  const search = async (word: string, first = false) => {
    const find = () => fieldsIn(doc.body).find(isSearch) as HTMLInputElement | undefined;
    if (!find() || !visible(word)) return "none";
    const type = (value: string) => {
      const el = find();
      if (!el) return false;
      put(el, value);
      enter(el);
      return true;
    };
    // The box may be for another list, whose rows say this name too: a room with what its guest asked for.
    const others = tables().filter((t) => !t.rows.some((r) => r[t.title] === word)).flatMap((t) => t.rows.slice(0, 40).map((r) => r[t.title])).filter((v): v is string => typeof v === "string" && v.length > 1 && visible(v)).slice(0, 3);
    const before = pageText();
    type("zqxvj");
    if (!(await until(() => pageText() !== before))) {
      type("");
      return note("search", "broken", "typing in it changes nothing on the page");
    }
    await wait(cfg.stepMs);
    if (!type(word)) return "none";
    let back = await until(() => visible(word));
    for (const other of back || first ? [] : others) {
      type("zqxvj");
      if (!(await until(() => !visible(other)))) continue;
      type(other);
      back = await until(() => visible(other));
      if (back) break;
    }
    type("");
    await until(() => visible(word));
    // Words of a row that is there already may be no name at all, such as "Nobody yet": what this run adds says more.
    if (!back && first) return "none";
    return note("search", back ? "works" : "broken", back ? undefined : "typing the name of an item does not find it");
  };
  /** The name of something in the app's list, as its row shows it. */
  const example = () => {
    const names = tables().flatMap((t) => t.rows.map((r) => r[t.title])).filter((v): v is string => typeof v === "string" && v.length >= 4 && v.length <= 60 && !v.includes("  "));
    const known = names.slice(0, 40).find((v) => rowOf(v)?.box.matches("li, tbody tr, article, [role=listitem], .card, .row, .item"));
    if (known) return known;
    for (const row of Array.from(doc.querySelectorAll("li, tbody tr, article, [role=listitem], .card, .row, .item"))) {
      if (!shown(row)) continue;
      const el = [row, ...Array.from(row.querySelectorAll("*"))].find((n) => n.children.length === 0 && /\p{L}{3}/u.test(n.textContent ?? "") && shown(n) && !n.closest("select, option, label"));
      const words = tidy(el?.textContent);
      if (words.length >= 4 && words.length <= 60) return words;
    }
    return undefined;
  };

  const remove = async () => {
    const there = () => places(current).length > 0;
    if (!there()) return note("remove", "none");
    const removers = (root: Element) => buttons(root).filter((b) => named(b, REMOVE) && !MANY.test(name(b)));
    asked = false;
    const row = rowOf(current);
    let button = row ? removers(row.box)[0] : undefined;
    if (!button) {
      const more = row ? buttons(row.box).find((b) => named(b, MORE)) : undefined;
      if (more) {
        await press(more);
        button = removers(doc.body).find((b) => b.closest("[role=menu], menu, details, .menu, dialog, [popover]"));
      }
    }
    if (!button) {
      // The item's own form or page has it.
      await goBack();
      await open(current, () => removers(front()).length > 0 && (inDialog(front()) || holding(current) !== undefined || places(current).length > 1));
      button = nearest(current, removers(front())) ?? (await inMenus(REMOVE));
    }
    if (!button) {
      await goBack();
      return note("remove", "none");
    }
    const from = front();
    const label = name(button);
    const held = JSON.stringify(store.dump());
    await press(button);
    const ask = front();
    if (inDialog(ask) && (ask !== from || removers(ask).some((b) => b !== button))) {
      const yes = buttons(ask).find((b) => named(b, /^\W*(?:delete|remove|yes|confirm|ok|discard)\b/i) && b !== button) ?? removers(ask).find((b) => b !== button);
      if (yes) {
        asked = true;
        await press(yes);
      }
    }
    const gone = await until(() => !there());
    // Undo is offered for a few seconds only, so it is looked for at once.
    const undoer = () => buttons(doc.body).find((el) => /^\W*undo\b/i.test(read(name(el))));
    if (gone && !asked) await until(() => undoer() !== undefined);
    const undo = undoer();
    // Mini asks in a window of its own what goes with it (removeRecord.ts), and only a person can answer there.
    if (!gone && doc.querySelector("mini-record")) return note("remove", "unclear", `Mini asked what goes with it after "${label}"`);
    // Something else went: in an app that is one form, the name was in a part of it that stays.
    if (!gone && JSON.stringify(store.dump()) !== held) return note("remove", "unclear", `"${label}" took something else away`);
    if (!gone) return note("remove", "broken", `after "${label}" the item is still there`);
    note("remove", "works", `"${label}"`);
    if (!undo) return asked ? note("undo", "none") : note("undo", "broken", `"${label}" took the item away without asking and offered no Undo`);
    await press(undo);
    return (await until(there)) || (await lookFor(current)) ? note("undo", "works") : note("undo", "broken", "Undo was pressed and the item did not come back");
  };

  // Buttons that do nothing. Many good ones change nothing at times (the view that is open, Copy, Today on today), so only one
  // with words of its own that no state explains counts. Add beside an empty box may well do nothing: the box has the attention.
  const idle: string[] = [];
  const QUIET = /^\W*add\W*$|\b(?:today|now|undo|redo|copy|print|share|export|download|import|save|all|refresh|play|start|stop|pause|check|next|previous|prev|back|this (?:week|month|day))\b|^[^\p{L}]*$/iu;
  const press1 = async () => {
    const state = () => {
      const values = fieldsIn(doc.body).map((f) => `${f.value}${(f as HTMLInputElement).checked === true}`).join();
      return `${doc.documentElement.className}${doc.body.outerHTML}${values}${JSON.stringify(store.dump())}${doc.querySelectorAll("dialog[open]").length}`;
    };
    if (doc.querySelector("canvas, video, audio")) return;
    const names = buttons(doc.body).filter((el) => el.matches("button, [role=button]") && !named(el, QUIET) && !named(el, REMOVE) && !named(el, LEAVE)).map(name);
    for (const words of [...new Set(names)].slice(0, 14)) {
      const el = buttons(doc.body).find((b) => name(b) === words);
      if (!el || el.matches("[aria-pressed=true], [aria-selected=true], [aria-checked=true], [aria-current], .active, .on, .selected, .current")) continue;
      const before = state();
      const focus = doc.activeElement;
      await press(el);
      if (!(await until(() => state() !== before || (doc.activeElement !== focus && doc.activeElement !== el)))) idle.push(words);
      await goBack();
    }
  };

  const loaded = new Promise<void>((resolve) => {
    if (doc.readyState === "complete") resolve();
    else win.addEventListener("load", () => resolve(), { once: true });
  });
  const send = () => {
    const kept: Record<string, string> = {};
    for (const [k, v] of Object.entries(saved ?? {})) {
      const value = typeof v === "string" ? v : JSON.stringify(v);
      if (typeof value === "string" && value.length <= cfg.maxValue) kept[k] = value;
    }
    const report = { type: "smoke-report", errors: mb.errors, warnings: [], pressed: [], skipped: [], filled: 0, saved: kept, everyday: { findings, mark, idle } };
    try {
      win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(report) }, "*");
    } catch {
      // A detached frame has nobody to tell.
    }
  };
  const run = async () => {
    await loaded;
    await wait(cfg.settleMs);
    await mb.flush();
    if (cfg.mode.kind === "kept") {
      const back = await lookFor(cfg.mode.mark);
      note("keep", back ? "works" : "broken", back ? undefined : "the app was closed and opened again, and the item it had saved shows nowhere");
      return;
    }
    // Words the first screen covers with a welcome are closed first.
    await goBack();
    const first = example();
    const early = first === undefined ? "none" : await search(first, true);
    if ((await addSomewhere()) === "works" && mark) {
      await edit();
      if (early === "none") await search(current);
      await remove();
      await goBack();
    }
    await press1();
  };
  run().then(send, send);
}
