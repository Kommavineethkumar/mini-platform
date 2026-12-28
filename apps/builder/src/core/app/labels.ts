// Labels on the records of a made app (docs/design/builder-app-labels.md): words a person puts on a record, whatever fields the app has.
//
// A label is only its word. Its colour is worked out from the word, by the same rule as a label on Mini's Board, so "Rush" is the same
// colour in every app a team makes and on its Board, with no list anyone has to keep in step. The word is always there beside the
// colour. The words are kept in the record itself, beside its fields: who may change the record may label it, and nobody else sees them.
//
// `labelKeeper` is the page side behind `mini.labels`; the blocks below are what a person sees. A form gives what it put on and took
// off, not the whole list, so two people who label the same record at once both keep what they did (records.ts `make`).
import { TONE_LIGHTS, TONES } from "./kitLook";

/** Where a record keeps its labels. What starts with "~" is never handed to the app (records.ts `aside`). */
export const LABELS_AT = "~:labels";
/** The Board's own limits, so that every label can go there as it is. */
export const LABEL_LIMITS = { most: 8, long: 24 } as const;

/** What a form gives for a record: what was put on it and taken off since it was opened. */
export interface LabelChange { add?: readonly string[]; off?: readonly string[] }
/** `mini.labels`. */
export interface Labels {
  /** The labels of one record of any table. */
  of(id: unknown): string[];
  /** Every label in use in this app, the most used first. */
  used(): string[];
  /** Words as labels: one space, no comma, none twice, no more and no longer than there is room for. */
  fit(words: readonly unknown[]): string[];
  hue(word: string): string;
  readonly most: number;
  readonly long: number;
}

/** Words as labels. Serialised into the page (records.ts `recordTools`): nothing here may come from outside. */
export function fitLabels(words: unknown, most: number, long: number): string[] {
  const out: string[] = [];
  for (const w of Array.isArray(words) ? words : []) {
    if (typeof w !== "string") continue;
    const word = Array.from(w.replace(/[\s,]+/g, " ").trim()).slice(0, long).join("").trim();
    if (word && out.length < most && !out.some((o) => o.toLowerCase() === word.toLowerCase())) out.push(word);
  }
  return out;
}

/** The colours by name, in the Board's order (ui/kit `HOME_TONES`): test/app-labels.test.ts holds the two together. */
export const HUES = ["orange", "blue", "green", "pink", "amber", "teal", "violet", "red"] as const;

/** Serialised into the page (records.ts): nothing here may come from outside. */
export function labelKeeper(fit: typeof fitLabels | null, limits: { most: number; long: number }, hues: readonly string[], io: { lists(): Iterable<Iterable<Record<string, unknown>>>; one(id: unknown): Record<string, unknown> | null | undefined }): Labels {
  const read = (r: Record<string, unknown> | null | undefined) => (fit && r && r["~:labels"] ? fit(r["~:labels"], limits.most, limits.long) : []);
  return Object.freeze({
    of: (id: unknown) => read(io.one(id)),
    used: () => {
      const all = new Map<string, { word: string; n: number }>();
      for (const rows of Array.from(io.lists())) for (const r of Array.from(rows)) for (const word of read(r)) {
        const had = all.get(word.toLowerCase());
        // Written in two ways, it is shown in one, whichever record comes first.
        if (had) { had.n++; if (word < had.word) had.word = word; }
        else all.set(word.toLowerCase(), { word, n: 1 });
      }
      return Array.from(all.values()).sort((a, b) => b.n - a.n || a.word.localeCompare(b.word)).map((x) => x.word);
    },
    fit: (words: readonly unknown[]) => (fit ? fit(words, limits.most, limits.long) : []),
    hue: (word: string) => {
      const w = String(word).trim().toLowerCase();
      // The words that mean something on the Board have the colour of that there too.
      if (/^(high risk|bug|blocked|urgent)$/.test(w)) return "red";
      if (/^(waiting|needs approval)$/.test(w)) return "amber";
      if (/^(verified|done|shipped)$/.test(w)) return "green";
      if (w === "agent") return "violet";
      let h = 0;
      for (const c of Array.from(w)) h = (h * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
      return hues[h % hues.length] ?? "blue";
    },
    most: limits.most,
    long: limits.long,
  });
}

/** Each colour as its words and the light fill under them, by day and by night. */
export const HUE_LOOKS: Readonly<Record<(typeof HUES)[number], { ink: readonly [string, string]; fill: readonly [string, string] }>> = {
  orange: { ink: ["#9a3c06", "#ffb27d"], fill: ["#ffdcc4", "#50311d"] }, // style-ok: colours for the generated app, not Mini
  blue: { ink: TONES.blue, fill: TONE_LIGHTS.blue }, // style-ok: the shared tones by their names
  green: { ink: TONES.green, fill: TONE_LIGHTS.green }, // style-ok: the shared tones by their names
  pink: { ink: TONES.rose, fill: TONE_LIGHTS.rose }, // style-ok: the shared tones by their names
  amber: { ink: TONES.amber, fill: TONE_LIGHTS.amber }, // style-ok: the shared tones by their names
  teal: { ink: TONES.teal, fill: TONE_LIGHTS.teal }, // style-ok: the shared tones by their names
  violet: { ink: TONES.violet, fill: TONE_LIGHTS.violet }, // style-ok: the shared tones by their names
  red: { ink: TONES.red, fill: TONE_LIGHTS.red }, // style-ok: the shared tones by their names
};
const night = ".mk-labels>.mk-tag{background:var(--hue-night);color:var(--ink-night)}";
const css = JSON.stringify(
  [
    // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
    ".mk-labels{display:flex;flex-wrap:wrap;align-items:center;gap:4px;min-width:0}",
    ".mk-labels>.mk-tag{background:var(--hue);color:var(--ink);white-space:nowrap}",
    `@media (prefers-color-scheme:dark){${night.replace(/^/, ":root:not(.light) ")}}`,
    `:root.dark ${night}`,
    ...HUES.map((h) => { const { ink, fill } = HUE_LOOKS[h]; return `[data-hue=${h}]{--ink:${ink[0]};--hue:${fill[0]};--ink-night:${ink[1]};--hue-night:${fill[1]}}`; }),
    // In a list and on a card: under the words, on a line of their own.
    // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
    ".mk-under{padding-top:4px}.item>.mk-under{padding-top:0}",
    // In a form.
    // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
    ".mk-labelled{display:grid;gap:8px}.mk-labelled .mk-tag{min-height:32px;padding-inline-end:2px;font-size:13px}.mk-labelled .mk-tag:has(.mk-off[hidden]){padding-inline-end:8px}",
    // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
    ".mk-off{display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:999px;background:none;color:inherit;font:inherit;font-size:16px;line-height:1;cursor:pointer}.mk-off:hover{background:color-mix(in srgb,currentColor 14%,transparent)}.mk-off:focus-visible{outline:2px solid currentColor;outline-offset:-3px}.mk-off[hidden]{display:none}",
    // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
    ".mk-labelled .mk-word{flex:1 1 140px;width:auto;min-width:0;max-width:260px}.mk-labelled [hidden]{display:none}.mk-labelled .button{min-height:32px;padding:0 12px;font-size:13px}",
    // Not on the record yet: an outline.
    // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
    ".mk-offer>.mk-tag{border:0;padding:0 10px;font-family:inherit;cursor:pointer;background:none!important;box-shadow:inset 0 0 0 1px color-mix(in srgb,currentColor 40%,transparent)}.mk-offer>.mk-tag::before{content:'+';padding-inline-end:4px}.mk-offer>.mk-tag:hover{box-shadow:inset 0 0 0 1px currentColor}.mk-offer>.mk-tag:focus-visible{outline:2px solid currentColor;outline-offset:2px}",
  ].join(""),
);

const r = String.raw;
export const LABELS_PARTS: Readonly<Record<string, string>> = {
  /** Words as labels, each in its colour. `with`: what else stands in one. */
  miniLabels: r`function miniLabels(words, cls, make) {
  miniCss("labels", ${css});
  const box = miniEl("span", "mk-labels" + (cls ? " " + cls : ""));
  box.append(...words.map((w) => {
    const t = make ? make(w) : miniEl("span", "tag", w);
    t.classList.add("tag", "mk-tag");
    t.setAttribute("data-hue", mini.labels.hue(w));
    return t;
  }));
  return box;
}`,
  /** Puts a record's labels on the row the app drew for it, under its words. One that shows them itself is left as it is. */
  miniLabelled: r`function miniLabelled(n, id) {
  const t = n && n.matches && !n.querySelector(".mk-labels") ? labelTags(id) : null;
  if (t) ((n.matches("tr") ? n.cells[0] : n.querySelector(".two-line, .grow, .open")) || n).append(t);
  return n;
}`,
  /** The labels in a form: what is on the record, each with a way to take it off, and one quiet button to add more. */
  miniLabelBox: r`function miniLabelBox(table, id, changed) {
  const host = typeof mini === "undefined" ? null : mini, all = host && host.labels, was = all && id ? all.of(id) : [];
  const may = Boolean(all) && (!host.can || host.can(id ? "edit" : "add", table, id || undefined));
  if (!all || (!may && !was.length)) return null;
  const row = miniEl("div", "whole mk-labelled", null, { role: "group", "aria-label": "Labels" }), said = miniEl("span", "mk-say", "", { role: "status" }), err = miniEl("span", "form-error");
  const input = miniEl("input", "field mk-word", null, { maxlength: all.long, placeholder: "Add a label", "aria-label": "Add a label", autocomplete: "off", enterkeyhint: "done", "data-k": "f:labels" }), open = miniEl("button", "button quiet", "Add a label", { type: "button", "data-k": "labels" }), offer = miniEl("div");
  const flat = (w) => w.toLowerCase(), has = (list, w) => list.some((x) => flat(x) === flat(w));
  // "only": a template (starts.ts) fills in no labels.
  const f = { name: "~:labels", label: "Labels", type: "labels", only: true, far: true, tags: true, file: was, was, input: open, row, err };
  f.raw = () => all.fit([...f.file, input.value]);
  f.change = () => { const now = f.raw(), add = now.filter((w) => !has(was, w)), off = was.filter((w) => !has(now, w)); return add.length || off.length ? { add, off } : null; };
  f.set = (v) => { f.file = all.fit(v || []); input.value = ""; f.paint(); };
  input.hidden = true;
  err.hidden = true;
  const put = (w) => {
    const now = all.fit([...f.file, w]), full = now.length === f.file.length && f.file.length >= all.most && !has(f.file, w);
    err.textContent = full ? "Take one off to add another." : "";
    err.hidden = !full;
    if (full) return;
    if (now.length > f.file.length) said.textContent = now[now.length - 1] + " added";
    f.file = now;
    input.value = "";
    f.paint();
    changed();
  };
  const offers = () => {
    const typed = flat(input.value.trim()), list = input.hidden || f.file.length >= all.most ? [] : all.used().filter((w) => !has(f.file, w) && flat(w).includes(typed)).slice(0, 8);
    offer.hidden = !list.length;
    offer.replaceChildren(...(list.length ? [miniLabels(list, "mk-offer", (w) => {
      const b = miniEl("button", "", w, { type: "button", "aria-label": "Add label " + w });
      b.addEventListener("click", () => { put(w); input.focus(); });
      return b;
    })] : []));
  };
  f.paint = () => {
    // Drawing it again takes the box out for a moment, and somebody may be typing in it.
    const typing = document.activeElement === input;
    const line = miniLabels(f.file, "", (w) => {
      const t = miniEl("span", "", w), off = miniEl("button", "mk-off", "×", { type: "button", "aria-label": "Take off label " + w });
      off.hidden = !may;
      off.addEventListener("click", () => {
        f.file = f.file.filter((x) => x !== w);
        said.textContent = w + " removed";
        err.hidden = true;
        f.paint();
        (input.hidden ? open : input).focus();
        changed();
      });
      t.append(off);
      return t;
    });
    if (may) line.append(input, open);
    open.hidden = !input.hidden;
    row.replaceChildren(line, offer, err, said);
    offers();
    if (typing) input.focus();
  };
  open.addEventListener("click", () => { input.hidden = false; f.paint(); input.focus(); });
  input.addEventListener("input", () => { if (input.value.includes(",")) put(input.value); offers(); changed(); });
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing || !input.value.trim()) return;
    e.preventDefault();
    put(input.value);
    input.focus();
  });
  f.paint();
  return f;
}`,
};
export const LABELS_BLOCKS: Readonly<Record<string, string>> = {
  labelTags: r`function labelTags(id) {
  const all = typeof mini === "undefined" || !mini.labels ? [] : mini.labels.of(id);
  return all.length ? miniLabels(all, "mk-under") : null;
}`,
};
export const LABELS_NEEDS: Readonly<Record<string, readonly string[]>> = {
  miniLabels: ["miniEl", "miniCss"],
  miniLabelled: ["labelTags"],
  miniLabelBox: ["miniEl", "miniLabels"],
  labelTags: ["miniLabels"],
};
