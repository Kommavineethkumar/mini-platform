// "How they are linked": the screen of Mini's Records window (recordsPanel.ts) that says what belongs to what in a made app, what
// happens to the rest when one record goes, and which links lead to a record that is gone (docs/design/builder-app-ties.md). It counts
// what this page has: links from other apps are neither counted nor named. Part of `PANEL_FILE`: serialised, so it names nothing outside.
import type { PanelUi } from "./bulkPanel";
import type { AppRecord, Move, RecordsIo, SomeRecords, TableField, TableSpec } from "./records";

/** Rows of what it is and what it says. */
export const TIES_CSS = [
  ".ties{display:grid;grid-template-columns:minmax(0,13em) minmax(0,1fr);gap:var(--sp-15) var(--sp-4);width:100%;margin:0}",
  ".ties dt{color:var(--muted,inherit)}",
  ".ties dd{display:grid;gap:var(--sp-1);margin:0}",
  "@media (max-width:480px){.ties{grid-template-columns:minmax(0,1fr);gap:var(--sp-1)}.ties dd{margin-bottom:var(--sp-2)}}",
].join("");

export function recordTies(io: RecordsIo, ui: PanelUi, some: (records: SomeRecords) => void) {
  const { el, button, num, count, capital, label } = ui;
  const { tools } = io;
  const are = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const spec = (name?: string) => io.tables.find((t) => t.name === name);
  const linked = (t: TableSpec) => t.fields.filter((f) => f.type === "link" && spec(f.table));
  /** Every field that names one of these. */
  const naming = (t: TableSpec) => io.tables.flatMap((o) => linked(o).filter((f) => f.table === t.name).map((f) => ({ o, f })));
  const held = (r: AppRecord, f: TableField) => (typeof r[f.name] === "string" ? (r[f.name] as string) : "");
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  /** What the field points at, with what the field is called when that says something else. */
  const target = (f: TableField, one: string) => `${capital(one)}${plain(label(f)) === plain(one) ? "" : ` (${label(f)})`}`;

  let root: HTMLElement | null = null;
  let due = false;
  io.onChange(() => {
    if (due || !root?.isConnected) return;
    due = true;
    setTimeout(() => {
      due = false;
      if (root?.isConnected) open();
    }, 40);
  });

  const one = (t: TableSpec) => {
    const rows = io.rows(t.name);
    const here = new Set(rows.map((r) => r.id));
    // Archived ones are counted, since they hang together with the rest, but nothing is asked about them.
    const now = rows.filter((r) => !tools.old(r));
    const out = linked(t);
    const others = t.fields.filter((f) => f.type === "record" && f.kind);
    const into = naming(t);
    const from = (must: boolean) => into.filter(({ o, f }) => f.required === must && o.partOf !== f.name && (!must || o !== t));
    const list = (at: typeof into) => [...new Set(at.map(({ o }) => o.many))];
    const row = (what: string, says: (string | false)[]) => { const lines = says.filter((s): s is string => !!s); return lines.length > 0 ? [el("dt", {}, what), el("dd", {}, ...lines.map((s) => el("div", {}, s)))] : []; };
    // While the shared records cannot be reached, what is missing may only not be here yet.
    const sure = !io.sharing()?.problem;
    const trouble = !sure ? [] : out.flatMap((f) => {
      const there = new Set(io.rows(f.table as string).map((r) => r.id));
      const lost = now.filter((r) => held(r, f) && !there.has(held(r, f)));
      if (lost.length === 0) return [];
      const ours = f.required ? [] : lost.filter((r) => io.may("edit", t.name, r.id));
      const words = `“${label(f)}” of ${count(lost.length, t)} names one that is gone.`;
      return [el("div", { class: "row" },
        el("p", { class: "bad" }, words),
        button(are(lost.length, "Show it", "Show them"), () => some({ table: t.name, ids: lost.map((r) => r.id) }), "", { "aria-label": `${are(lost.length, "Show it", "Show them")}: ${words}` }),
        ours.length > 0 && button("Empty it", () => void empty(t, f, ours.map((r) => r.id)), "", { "aria-label": `Empty “${label(f)}” in ${count(ours.length, t)}` }))];
    });
    const used = new Set(into.flatMap(({ o, f }) => io.rows(o.name).map((r) => held(r, f))));
    const free = into.length > 0 && sure ? now.filter((r) => !used.has(r.id)) : [];
    return el("section", {},
      el("h3", {}, `${capital(t.many)} (${num(rows.length)})`),
      el("dl", { class: "ties" },
        ...row("Belongs to", [
          ...out.map((f) => { const to = spec(f.table) as TableSpec; return `${target(f, to === t ? `another ${t.one}` : to.one)}${f.required ? ", always" : ""}`; }),
          ...others.map((f) => `${target(f, f.kind as string)}, kept in another app`),
        ]),
        ...row("Has", into.filter(({ o }, i) => into.findIndex((x) => x.o === o) === i).map(({ o }) => {
          const n = io.rows(o.name).filter((r) => into.some((x) => x.o === o && here.has(held(r, x.f)))).length;
          return `${capital(o.many)}${n > 0 ? ` (${num(n)})` : ""}`;
        })),
        ...row("When one is removed", into.length === 0 ? ["Nothing else changes."] : [
          ...into.filter(({ o, f }) => o.partOf === f.name).map(({ o }) => `${capital(o.many)} are removed with it.`),
          from(true).length > 0 && `It can’t go while it has ${tools.or(list(from(true)))}, unless they go with it.`,
          ...from(false).filter(({ o, f }) => !f.required || o === t).map(({ o, f }) => (f.required ? `${capital(o.many)} stay as they are, and still name it.` : `${capital(o.many)} stay, with “${label(f)}” empty.`)),
        ])),
      ...trouble,
      free.length > 0 && el("div", { class: "row" }, el("p", {}, `Nothing is linked to ${free.length === now.length ? "any of them" : free.length === 1 ? "one of them" : `${num(free.length)} of them`}.`), free.length < now.length && button(are(free.length, "Show it", "Show them"), () => some({ table: t.name, ids: free.map((r) => r.id) }), "", { "aria-label": `Show the ${t.many} that nothing is linked to` })));
  };

  /** Worked out again when it is pressed: a teammate may have changed one meanwhile. */
  const empty = async (t: TableSpec, f: TableField, ids: string[]) => {
    const there = new Set(io.rows(f.table as string).map((r) => r.id));
    const moves = io.rows(t.name).filter((r) => ids.includes(r.id) && held(r, f) && !there.has(held(r, f)) && io.may("edit", t.name, r.id)).map((r): Move => ({ table: t.name, from: r, to: { ...r, [f.name]: null, updatedAt: Date.now() } }));
    if (moves.length === 0) return open();
    try {
      await ui.act(`“${label(f)}” is now empty in ${count(moves.length, t)}.`, moves);
      open();
    } catch (err) {
      open(ui.said(err), true);
    }
  };

  const open = (word = "", bad = false): void => {
    const about = io.tables.filter((t) => linked(t).length > 0 || naming(t).length > 0 || t.fields.some((f) => f.type === "record" && f.kind));
    root = el("p", { class: "sub" }, "What belongs to what in this app, and what happens to the rest when one is removed. Links from other apps are not counted.");
    ui.show("How they are linked", [word && el("p", { class: bad ? "bad" : "", role: bad ? "alert" : "status" }, word), ui.note(open), root, ...about.map(one)], [button("Back", ui.home), button("Done", ui.close, "go")]);
  };
  return {
    /** Some table of the app names another one. */
    any: () => io.tables.some((t) => linked(t).length > 0),
    open: () => open(),
  };
}
