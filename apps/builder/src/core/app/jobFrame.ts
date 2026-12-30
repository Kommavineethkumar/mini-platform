// One test of a made app, or the part of it up to a "reopen", carried out in a hidden frame (jobTests.ts has the tests, jobRun.ts
// the order). It goes by what a person can see: buttons and fields by their names, rows by the words in them, text on the page. An
// open dialog comes before what is behind it, and a control may take a moment to show. The report comes from the app's own realm,
// so it is a quality signal and not a security gate. `jobInFrame` is serialised into the frame and uses nothing from this module.
import type { JobStep } from "./jobTests";

/** `or`: what the app's language calls the button or text that the test names with Mini's English word (words.ts `saidThere`). */
export type FrameStep = JobStep & { or?: string };
export interface JobFrameConfig {
  channel: string;
  steps: readonly FrameStep[];
  settleMs: number;
  stepMs: number;
  /** Longest wait for a button or field to show, and for a result. */
  showMs: number;
  maxValue: number;
  maxSaw: number;
  /** For an app with examples: the key that says a first record of the person's own ended them (records.ts). Else "". */
  seeded: string;
}

export const jobScript = (cfg: JobFrameConfig): string => `function(w,s){(${jobInFrame.toString()})(w,s,${JSON.stringify(cfg)})}`;

function jobInFrame(win: Window & typeof globalThis & { __mb?: unknown }, store: { dump(): Record<string, unknown> }, cfg: JobFrameConfig) {
  type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  const doc = win.document;
  const mb = win.__mb as { flush(): Promise<void>; errors: Array<{ message: string; line: number | null; trigger?: string }> };
  win.confirm = () => true;
  win.alert = () => undefined;
  win.prompt = () => null;
  win.print = () => undefined;

  const wait = (ms: number) => new Promise<void>((resolve) => win.setTimeout(resolve, ms));
  /** Tries `get` until it gives something or the time is up. */
  const until = async <T>(get: () => T | null | false | undefined): Promise<T | null> => {
    for (let waited = 0; ; waited += 40) {
      const got = get();
      if (got) return got;
      if (waited >= cfg.showMs) return null;
      await wait(40);
    }
  };
  const norm = (t: string | null | undefined) => (t ?? "").replace(/[\s\u00a0\u202f]+/g, " ").trim().toLowerCase();
  const shown = (el: Element) => {
    if (el.closest("[data-mini-jobs]") || el.closest("dialog:not([open])") || (el.closest("details:not([open])") && !el.closest("summary"))) return false;
    for (let n: Element | null = el; n; n = n.parentElement) {
      const cs = win.getComputedStyle(n);
      if ((n as HTMLElement).hidden || cs.display === "none") return false;
    }
    return win.getComputedStyle(el).visibility !== "hidden";
  };
  const front = (): Element => {
    const open = Array.from(doc.querySelectorAll("dialog[open], [role=dialog], [aria-modal=true]")).filter(shown);
    return open[open.length - 1] ?? doc.body;
  };
  const PRESS = "button, [role=button], [role=tab], [role=menuitem], [role=option], [role=switch], [role=checkbox], [role=radio], input[type=button], input[type=submit], input[type=checkbox], input[type=radio], summary, a[href]";
  const labels = (el: Element) => Array.from((el as HTMLInputElement).labels ?? []).map((l) => l.textContent);
  const labelled = (el: Element) => (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => doc.getElementById(id)?.textContent);
  /** A person sees and presses the label of a tick box that is drawn some other way. */
  const seen = (el: Element) => shown(el) || (el.matches("input[type=checkbox], input[type=radio]") && Array.from((el as HTMLInputElement).labels ?? []).some(shown));
  const presses = (root: Element) => Array.from(root.querySelectorAll(PRESS)).filter((el) => !(el as HTMLButtonElement).disabled && el.getAttribute("aria-disabled") !== "true" && seen(el));
  const pressNames = (el: Element) =>
    [el.getAttribute("aria-label"), ...labelled(el), el.textContent, ...labels(el), el.matches("input[type=button], input[type=submit]") ? (el as HTMLInputElement).value : "", el.getAttribute("title")].map(norm).filter(Boolean);
  const fields = (root: Element) => (Array.from(root.querySelectorAll("input:not([type=hidden]):not([type=button]):not([type=submit]), textarea, select, [contenteditable=true], [contenteditable=''], [role=textbox]")) as Field[]).filter((el) => !el.disabled && shown(el));
  const fieldNames = (el: Element) => {
    const legend = el.closest("fieldset")?.querySelector("legend");
    return [el.getAttribute("aria-label"), ...labelled(el), ...labels(el), el.getAttribute("placeholder"), el.getAttribute("title"), el.getAttribute("name"), legend?.textContent].map(norm).filter(Boolean);
  };
  /** By the whole name first, then by how it starts, then by a part of it. A mark such as "*" or "+" by a name does not count. */
  const bare = (s: string) => s.replace(/^[^\p{L}\p{N}$€£#]+|[^\p{L}\p{N}%)]+$/gu, "");
  const match = <E extends Element>(all: E[], names: (el: E) => string[], name: string): E[] => {
    const want = norm(name), short = bare(want);
    for (const test of [(n: string) => n === want, (n: string) => short !== "" && bare(n) === short, (n: string) => n.startsWith(want), (n: string) => n.includes(want)]) {
      const hit = all.filter((el) => names(el).some(test));
      if (hit.length) return hit;
    }
    return [];
  };

  /** A message that comes and goes is not the page: "Removed Quill Test Ltd". */
  const passing = (el: Element) => el.closest("[role=status], [role=alert], [aria-live]:not([aria-live=off]), .toast, .undo, output") !== null;
  /** The innermost elements that show `text`. */
  const places = (text: string, root: Element) => {
    const want = norm(text), out: Element[] = [];
    for (const el of [root, ...Array.from(root.querySelectorAll("*"))]) {
      if (el.closest("script, style, template, select, datalist") || !norm(el.textContent).includes(want)) continue;
      if (Array.from(el.children).some((c) => !c.matches("script, style, template, select, datalist") && norm(c.textContent).includes(want)) || !shown(el)) continue;
      out.push(el);
    }
    return out;
  };
  /** Words in a text field count for a row (a list whose names are typed in place), but for a field this test filled itself. */
  const typed = new Set<Element>();
  const holds = (text: string, root: Element) =>
    (Array.from(root.querySelectorAll("input:not([type=search]), textarea")) as HTMLInputElement[]).filter((el) => norm(el.value) === norm(text) && !typed.has(el) && !["hidden", "checkbox", "radio"].includes(el.type) && shown(el));
  // biome-ignore lint/performance/useDomNodeTextContent: a test goes by the text a person can see, which textContent would not prove
  const reads = (el: Element) => (el as HTMLElement).innerText ?? el.textContent ?? "";
  /** What a page reads to a person, for whoever mends it: of a list to choose from only the words that are chosen. */
  const read = (el: Element) => Array.from(el.querySelectorAll("select")).reduce((t, s) => t.replace(reads(s) || "\n", () => s.selectedOptions[0]?.text ?? ""), reads(el)).replace(/\s+/g, " ").trim().slice(0, cfg.maxSaw);
  /** The lines, cards or rows that show `words`: around each place, out to the nearest box that `has` what is looked for. */
  const rowsWith = <T>(words: string, has: (box: Element) => T | null | undefined | false): T | null => {
    for (const root of front() === doc.body ? [doc.body] : [front(), doc.body]) {
      const at = [...places(words, root).filter((el) => !passing(el)), ...holds(words, root)];
      for (const el of at) {
        const row = el.closest("li, tr, article, [role=listitem], [role=row], [data-id], .card, .row, .item");
        for (let n: Element | null = el; n && n !== doc.body && n !== root.parentElement; n = n.parentElement) {
          const got = has(n);
          if (got) return got;
          if (n === row) break;
        }
      }
    }
    return null;
  };
  const control = (name: string, row?: string): Element | null => {
    if (row) return rowsWith(row, (box) => (box.matches(PRESS) && match([box], pressNames, name)[0]) || match(presses(box), pressNames, name)[0]);
    const near = front();
    const hit = match(presses(near), pressNames, name)[0] ?? (near === doc.body ? undefined : match(presses(doc.body), pressNames, name)[0]);
    // A row or card that opens on a press is named by the words in it.
    return hit ?? places(name, near).find((el) => !passing(el) && !el.closest("h1, h2, label, p")) ?? null;
  };
  const field = (name: string, row?: string): Field | null => {
    if (row) return rowsWith(row, (box) => match(fields(box), fieldNames, name)[0]);
    const near = front();
    return match(fields(near), fieldNames, name)[0] ?? (near === doc.body ? null : (match(fields(doc.body), fieldNames, name)[0] ?? null));
  };
  const showing = (text: string, row?: string) => {
    const want = norm(text);
    if (row) return Boolean(rowsWith(row, (box) => norm(reads(box)).includes(want) || holds(text, box).length > 0));
    return norm(reads(doc.body)).includes(want) || holds(text, doc.body).length > 0;
  };
  const absent = (text: string, row?: string) => {
    if (row || !showing(text)) return !showing(text, row);
    const at = places(text, doc.body);
    return at.length > 0 && at.every(passing) && holds(text, doc.body).length === 0;
  };

  let last: Field | undefined;
  const say = (el: Element, type: string) => el.dispatchEvent(new win.Event(type, { bubbles: true }));
  const day = (value: string) => {
    const m = /^today\s*(?:([+-])\s*(\d{1,3}))?$/i.exec(value);
    if (!m) return null;
    const d = new Date();
    d.setDate(d.getDate() + (m[1] === "-" ? -1 : 1) * Number(m[2] ?? 0));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const put = (el: Field, value: string) => {
    last = el;
    if (el.isContentEditable && el.value === undefined) {
      el.focus();
      el.textContent = value;
      say(el, "input");
      el.blur();
      return true;
    }
    if (el.type === "checkbox" || el.type === "radio") {
      const on = !/^(?:|no|off|false|0)$/i.test(value);
      if ((el as HTMLInputElement).checked !== on) el.click();
      return true;
    }
    let v = day(value) ?? value;
    if (el.type === "datetime-local" && /^\d{4}-\d\d-\d\d$/.test(v)) v += "T09:00";
    if (el.tagName === "SELECT") {
      const all = Array.from((el as HTMLSelectElement).options).filter((o) => !o.disabled);
      const option = all.find((o) => norm(o.text) === norm(v)) ?? all.find((o) => norm(o.value) === norm(v)) ?? all.find((o) => norm(o.text).includes(norm(v)));
      if (!option) return false;
      v = option.value;
    } else typed.add(el);
    el.focus();
    el.value = v;
    say(el, "input");
    say(el, "change");
    return true;
  };
  const enter = (el: Field) => {
    const init = { key: "Enter", code: "Enter", bubbles: true, cancelable: true };
    const go = el.dispatchEvent(new win.KeyboardEvent("keydown", init));
    el.dispatchEvent(new win.KeyboardEvent("keyup", init));
    if (go && el.form && el.tagName === "INPUT") el.form.requestSubmit();
  };

  let tried: { done: number; total: number; failed?: { step: string; after: boolean; saw?: string; at?: string; own?: true } } = { done: 0, total: cfg.steps.length };
  /** Whether the app's examples have made room for a first record of the person's own. */
  const ended = () => cfg.seeded !== "" && String(store.dump()[cfg.seeded] ?? "") === "1";
  let before = false;
  const run = async () => {
    if (doc.readyState !== "complete") await new Promise<void>((resolve) => win.addEventListener("load", () => resolve(), { once: true }));
    await wait(cfg.settleMs);
    await mb.flush();
    before = ended();
    for (const [i, step] of cfg.steps.entries()) {
      let ok = false, missing = false;
      if (step.kind === "press") {
        if (norm(step.name) === "enter" && last?.isConnected) {
          enter(last);
          ok = true;
        } else {
          const el = await until(() => control(step.name, step.row) ?? (step.or ? control(step.or, step.row) : null));
          if (el) (el as HTMLElement).click();
          ok = el !== null;
          missing = !ok;
        }
      } else if (step.kind === "fill") {
        const el = await until(() => field(step.name, step.row));
        if (el) ok = put(el, step.value);
        // A choice made of buttons is filled by pressing the one with those words.
        else {
          const el = control(step.value, step.row);
          if (el) (el as HTMLElement).click();
          ok = el !== null;
        }
        missing = !ok;
      } else if (step.kind === "expect") ok = (await until(() => showing(step.text, step.row) || (step.or && showing(step.or, step.row)))) !== null;
      else if (step.kind === "absent") ok = (await until(() => absent(step.text, step.row) && (!step.or || absent(step.or, step.row)))) !== null;
      if (!ok) {
        // Where words still stand that should be gone: a list may be right and the part beside it not.
        const left = step.kind === "absent" ? places(step.text, doc.body).find((el) => !passing(el)) : undefined;
        const at = left ? (left.cloneNode(false) as Element).outerHTML.replace(/<\/[^>]*>$/, "").slice(0, 120) : "";
        tried = { done: i, total: cfg.steps.length, failed: { step: step.kind, after: !missing, saw: read(front()), ...(at ? { at } : {}), ...(!before && ended() ? { own: true } : {}) } };
        return;
      }
      if (step.kind === "press" || step.kind === "fill") {
        await wait(cfg.stepMs);
        await mb.flush();
      }
      tried.done = i + 1;
    }
    // A page that saves while a person types waits for a pause first.
    await wait(cfg.showMs / 2);
    await mb.flush();
  };
  const send = () => {
    const saved: Record<string, string> = {};
    for (const [k, v] of Object.entries(store.dump())) {
      const value = typeof v === "string" ? v : JSON.stringify(v);
      if (typeof value === "string" && value.length <= cfg.maxValue) saved[k] = value;
    }
    try {
      win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify({ type: "smoke-report", errors: mb.errors, warnings: [], pressed: [], skipped: [], filled: 0, saved, tried }) }, "*");
    } catch {
      // A detached frame has nobody to tell.
    }
  };
  run().then(send, send);
}
