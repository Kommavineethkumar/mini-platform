// "Print or save" in the Records window (docs/design/builder-app-take-out.md): records as a clean page for paper or a PDF, or as a
// spreadsheet. It shows the page before it is printed. What goes in a file is worked out in takeOut.ts, and the printing is
// `mini.print`'s own (print.ts); recordsPanel.ts has the window itself and hands it over as `ui`.
//
// One closed function, serialised with `toString()` into the window's file: nothing outside its own body.
import { longPaper } from "./longText";
import type { recordBulk } from "./bulk";
import type { PanelUi } from "./bulkPanel";
import type { printer } from "./print";
import type { AppRecord, RecordsIo, TableField, TableSpec } from "./records";
import type { OutPart, sheetWriter } from "./takeOut";

export const OUT_CSS = [
  ".out{display:grid;grid-template-columns:minmax(0,260px) minmax(0,1fr);gap:var(--sp-6);align-items:start}",
  ".out>div{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--sp-4)}",
  ".out details{border:1px solid var(--border,currentColor);border-radius:var(--r-lg)}",
  ".out summary{padding:var(--sp-2) var(--sp-3);cursor:pointer}",
  ".out details>div{display:grid;gap:var(--sp-2);max-height:220px;padding:var(--sp-1) var(--sp-3) var(--sp-3);overflow:auto}",
  ".out .link{padding:0;border:0;background:none;color:inherit;text-decoration:underline;text-underline-offset:2px;cursor:pointer}",
  ".desk{position:relative;max-height:500px;padding:var(--sp-4);border-radius:var(--r-xl);background:var(--page,transparent);overflow:hidden}",
  // style-ok: ink on paper. The page is black on white whatever theme the app is shown in
  ".desk .page{position:relative;margin:0 auto;border-radius:3px;background:#fff;box-shadow:0 1px 2px rgb(0 0 0/.12),0 8px 24px rgb(0 0 0/.1);overflow:hidden}",
  ".desk .page>*{position:absolute;top:0;left:0;transform-origin:0 0}",
  "@media (max-width:760px){.out{grid-template-columns:minmax(0,1fr)}.desk{max-height:320px}}",
  "@media (pointer:coarse){.out summary{min-height:44px;padding-block:var(--sp-3)}.out .link{min-height:44px}}",
].join("");

/** On paper, and in the picture of it: in the app's own page, so what the app says about its elements is taken back first. */
const P = "[data-mini-paper]";
export const PAPER_CSS = [
  // style-ok: ink on paper. What is printed is black on white whatever theme it is shown in
  `${P}{all:initial;box-sizing:border-box;--ink:#18181b;--soft:#52525b;--line:#d4d4d8;display:block;color:var(--ink);background:#fff;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;font-size:12px;line-height:1.45;font-variant-numeric:tabular-nums;print-color-adjust:exact;-webkit-print-color-adjust:exact}`, // style-ok: on paper
  `${P} :not(style){all:revert;box-sizing:border-box}`,
  `${P} h1{margin:0;font-size:22px;font-weight:600;line-height:1.25}`, // style-ok: a heading on paper
  `${P} h2{margin:0 0 6px;font-size:15px;font-weight:600;line-height:1.3;break-after:avoid}`, // style-ok: the same
  `${P} .about{margin:4px 0 18px;color:var(--soft)}`, // style-ok: on paper
  `${P} .part+.part{margin-top:26px}`, // style-ok: on paper
  `${P} table{width:100%;border-collapse:collapse;font-size:inherit}`,
  `${P} thead{display:table-header-group}`,
  `${P} tr{break-inside:avoid}`,
  `${P} :is(th,td){padding:6px 12px 6px 0;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;font-weight:400;white-space:pre-line}`, // style-ok: on paper
  `${P} :is(th,td):last-child{padding-right:0}`,
  `${P} thead th{border-bottom-color:var(--ink);color:var(--soft);font-weight:600;vertical-align:bottom}`,
  `${P} tbody th{font-weight:600}`,
  `${P} .sum>*{border-top:1px solid var(--ink);border-bottom:0;font-weight:600}`,
  `${P} .n{text-align:right;white-space:nowrap}`,
  `${P} .d{white-space:nowrap}`,
  `${P} .u{overflow-wrap:anywhere;min-width:90px}`, // style-ok: on paper
  `${P} .l{min-width:150px}`, // style-ok: on paper
  `${P}.many{font-size:10px}`, // style-ok: on paper
  `${P} .one{padding:14px 0 16px;border-top:1px solid var(--line);break-inside:avoid}`, // style-ok: on paper
  `${P} .one:has(.l,img){break-inside:auto}`,
  `${P}.alone .one{padding-top:0;border-top:0}`,
  `${P}.alone .one+.one{break-before:page}`,
  `${P} dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 24px;margin:0}`, // style-ok: on paper
  `${P} dl>div{break-inside:avoid}`,
  `${P} dl>.whole{grid-column:1/-1}`,
  `${P} dt{color:var(--soft);font-size:11px}`, // style-ok: on paper
  `${P} dd{margin:0;white-space:pre-line;overflow-wrap:anywhere}`,
  `${P} .shots{display:flex;flex-wrap:wrap;gap:8px}${P} .shots img{max-width:210px;max-height:210px}`, // style-ok: on paper
  `${P} img{display:block;max-width:100%;max-height:300px;margin-top:4px;border-radius:4px;break-inside:avoid}`, // style-ok: on paper
  longPaper(P),
].join("");

/** Some records to choose from, in the order they are shown: the ticked ones, the ones that match, all of them. */
export interface OutChoice {
  /** Behind "Only": "the 3 ticked". */
  label: string;
  ids: string[];
  /** What the page says about them, when they are not all: `that match "oslo"`. */
  about?: string;
}
export interface OutAsk {
  /** Null: every table that has some. */
  t: TableSpec | null;
  /** The first one is what is shown first. None: all of them. */
  choices?: OutChoice[];
  back(): void;
}
/** What the window lends this screen (recordsPanel.ts). */
export interface OutUi extends PanelUi {
  during(words: string, work: () => Promise<() => void>, failed: (message: string) => void): Promise<void>;
  /** Hands a file to the person's downloads, and answers with its name. */
  save(name: string, type: string, data: BlobPart): string;
  fileName(s: string): string;
  today(): string;
}
type How = "list" | "full" | "alone";

export function recordsOutScreen(win: Window, io: RecordsIo, ui: OutUi, cfg: { app: string; paper: string }, sheets: ReturnType<typeof sheetWriter>, print: ReturnType<typeof printer>, bulk: ReturnType<typeof recordBulk>) {
  const doc = win.document;
  const { el, button, choose, num, count, capital, label } = ui;
  const { tools } = io;
  /** What was chosen for a table, while the app is open. */
  const kept = new Map<string, { off: Set<string>; how: How | null; open: boolean }>();
  /** Pictures of one print: more of them, and the page takes minutes. */
  const PICTURES = 200;

  const are = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const copied = (p: OutPart) => `${count(p.records.length, p.t)} ${are(p.records.length, "is", "are")} copied. Paste ${are(p.records.length, "it", "them")} in a mail or a spreadsheet.`;
  const REFUSED = "Copying did not work here. Save a spreadsheet instead.";

  let redraw: (() => void) | null = null;
  let due = false;
  io.onChange(() => {
    if (due || !redraw) return;
    due = true;
    setTimeout(() => {
      due = false;
      redraw?.();
    }, 60);
  });

  // ---- the page

  const isPicture = (v: unknown) => /^image\/(?!svg)/.test(String((v as { type?: unknown } | null)?.type ?? ""));
  const filled = (f: TableField, v: unknown) => !tools.blank(v) && !(f.type === "yesno" && v !== true);
  const kind = (f: TableField) => (f.type === "number" ? "n" : f.type === "date" || f.type === "datetime" ? "d" : f.type === "url" || f.type === "email" ? "u" : f.type === "long" ? "l" : "");

  /** Its headings, lists and names, and each link with its address behind it. */
  const long = (f: TableField, v: unknown) => (f.type === "long" && typeof v === "string" && v ? io.long?.(v) : undefined);

  /** Puts the picture there, in place of its name. */
  const load = async (img: HTMLImageElement, file: unknown) => {
    try {
      img.src = (await io.file?.url(file)) ?? "";
      await img.decode?.();
      img.nextElementSibling?.remove();
    } catch {
      // It is on a teammate's computer, or no picture after all: its name says which one it is.
      img.remove();
    }
  };
  /** The records as elements for paper. `few`: only what fits the picture of the first page. `pictures` hears of every place for one. */
  const paper = (parts: OutPart[], how: How, about: string, few: number, pictures?: (img: HTMLImageElement, file: unknown) => void): HTMLElement => {
    const root = el("div", { "data-mini-paper": "", ...(how === "alone" ? { class: "alone" } : {}) });
    const one = parts.length === 1 ? (parts[0] as OutPart) : null;
    let wide = false;
    const single = one && one.records.length === 1 && how !== "list" ? (one.records[0] as AppRecord) : null;
    const head = el("h1", {}, one && single ? tools.called(one.t, single) : one ? capital(one.t.many) : cfg.app);
    const blocks = parts.map((p) => {
      const rows = p.records.slice(0, few).map((r) => tools.work(p.t, r));
      const title = one ? [] : [el("h2", {}, `${capital(p.t.many)} (${num(p.records.length)})`)];
      if (how === "list") {
        // A column with nothing in it is only empty paper.
        const fields = p.fields.filter((f) => f.name === p.t.title || p.records.some((r) => !tools.blank((f.works ? tools.work(p.t, r) : r)[f.name])));
        const room = fields.reduce((n, f) => n + (f.type === "long" ? 3 : f.type === "text" || f.type === "link" || f.type === "record" || f.type === "url" || f.type === "email" || f.type === "list" ? 1.6 : 1), 0);
        if (room > 8) wide = true;
        if (room > 14) root.classList.add("many");
        const names = (f: TableField) => (kind(f) ? { class: kind(f) } : {});
        // 33.7 under 26.35 reads as another size of number: as many places after the point as the longest has.
        const places = new Map(fields.filter((f) => f.type === "number").map((f) => [f.name, Math.min(6, Math.max(0, ...rows.map((r) => /\.(\d+)$/.exec(String(r[f.name] ?? ""))?.[1]?.length ?? 0)))]));
        const says = (f: TableField, v: unknown) => (typeof v === "number" && places.get(f.name) ? v.toLocaleString(undefined, { minimumFractionDigits: places.get(f.name), maximumFractionDigits: 10 }) : bulk.show(f, v));
        // Under the last record what the numbers of all of them come to. In the picture of a first page that is not the last one there is none.
        const sums = new Map(p.records.length > 1 && rows.length === p.records.length ? fields.flatMap((f) => { const got = tools.adding(p.t, f) === "sum" ? tools.total(f.name, rows) : null; return got?.count && got.sum !== null ? [[f, tools.apart(p.t, f, rows).join(", ") || says(f, got.sum)] as const] : []; }) : []);
        return el("div", { class: "part" }, ...title, el("table", {},
          el("thead", {}, el("tr", {}, ...fields.map((f) => el("th", { scope: "col", ...names(f) }, label(f))))),
          el("tbody", {}, ...rows.map((r) => el("tr", {}, ...fields.map((f) => (f.name === p.t.title ? el("th", { scope: "row", ...names(f) }, says(f, r[f.name])) : el("td", names(f), long(f, r[f.name]) ?? says(f, r[f.name])))))),
            sums.size > 0 && el("tr", { class: "sum" }, ...fields.map((f) => (f.name === p.t.title ? el("th", { scope: "row" }, "Total") : el("td", names(f), sums.get(f) ?? "")))))));
      }
      return el("div", { class: "part" }, ...title, ...rows.map((r) => el("div", { class: "one" }, single ? null : el("h2", {}, tools.title(p.t, r)), el("dl", {}, ...p.fields.filter((f) => f.name !== p.t.title && filled(f, r[f.name])).map((f) => {
        const v = r[f.name];
        const files = f.type === "file" ? [v].flat() : [], shots = pictures ? files.filter(isPicture) : [];
        // Each picture stands with its name until it is there (`load`); what is no picture is named after them.
        if (files.length > 1 && shots.length > 0)
          return el("div", { class: "whole" }, el("dt", {}, label(f)), el("dd", {}, el("div", { class: "shots" }, ...shots.map((k) => {
            const img = el("img", { alt: "" });
            pictures?.(img, k);
            return el("div", {}, img, el("span", {}, bulk.show({ ...f, many: undefined }, k)));
          })), bulk.show(f, files.filter((k) => !shots.includes(k)))));
        const picture = shots.length > 0 ? el("img", { alt: "" }) : null;
        if (picture) pictures?.(picture, shots[0]);
        const words = bulk.show(f, v);
        return el("div", { class: picture || f.type === "long" || words.length > 90 ? `whole${f.type === "long" ? " l" : ""}` : "" }, el("dt", {}, label(f)), el("dd", {}, ...(picture ? [picture, el("span", {}, words)] : [long(f, v) ?? words])));
      })))));
    });
    // style-ok: the numbers of the pages, in ink on paper
    root.append(el("style", {}, `${cfg.paper}@page{${wide ? "size:landscape;" : ""}@bottom-right{content:counter(page) " / " counter(pages);font:9pt system-ui,sans-serif;color:#52525b}}`), head, el("p", { class: "about" }, about), ...blocks);
    if (wide) root.dataset.wide = "";
    return root;
  };

  // ---- the screen

  const open = (ask: OutAsk, word = "", bad = false, at = 0) => {
    const { t } = ask;
    const mine = kept.get(t?.name ?? "") ?? { off: new Set<string>(), how: null, open: false };
    kept.set(t?.name ?? "", mine);
    const choices = ask.choices ?? [];
    const choice = choices[at];
    const rowsOf = (spec: TableSpec): AppRecord[] => {
      if (!choice) return io.rows(spec.name);
      const now = new Map(io.rows(spec.name).map((r) => [r.id, r]));
      return choice.ids.flatMap((id) => now.get(id) ?? []);
    };
    /** Worked out again at every press: a teammate may have changed one meanwhile. */
    const parts = (): OutPart[] =>
      (t ? [t] : io.tables)
        .map((spec) => {
          const fields = [...spec.fields.filter((f) => f.name === spec.title), ...spec.fields.filter((f) => f.name !== spec.title)];
          return { t: spec, fields: t ? fields.filter((f) => f.name === spec.title || !mine.off.has(f.name)) : fields, records: rowsOf(spec) };
        })
        .filter((p) => p.records.length > 0);
    /** To paste in a mail or a sheet. */
    const copy = async () => {
      try {
        const part = parts()[0] as OutPart;
        await win.navigator.clipboard.writeText(sheets.tabbed(part));
        again(copied(part));
      } catch {
        again(REFUSED, true);
      }
    };
    const total = parts().reduce((n, p) => n + p.records.length, 0);
    /** One record is worth reading whole, many are worth comparing, until something else is chosen. */
    const how = (): How => (total === 1 ? (mine.how === "list" ? "list" : "full") : (mine.how ?? "list"));
    const day = () => new Date().toLocaleDateString(undefined, { dateStyle: "long" });
    const about = (all: OutPart[]) => {
      const p = all[0];
      const many = t && p ? `${count(p.records.length, t)}${choice?.about ? ` ${choice.about}` : ""}` : "";
      return [t ? cfg.app : "", many, day()].filter(Boolean).join(" · ");
    };
    const name = () => {
      const all = parts();
      const only = t && all[0]?.records.length === 1 ? tools.title(t, all[0].records[0] as AppRecord) : "";
      return ui.fileName(only || (t ? capital(t.many) : cfg.app));
    };
    const again = (word = "", bad = false, to = at) => open(ask, word, bad, to);

    // ---- its picture

    const page = el("div", { class: "page" });
    const desk = el("div", { class: "desk", role: "img", "aria-label": "How the first page looks" }, page);
    const draw = () => {
      const all = parts();
      if (all.length === 0) return void page.replaceChildren();
      const sheet = paper(all, how(), about(all), how() === "list" ? 40 : how() === "full" ? 8 : 1, io.file ? (img, file) => void load(img, file) : undefined);
      // A page of 210 by 297 mm, with the edges the print has. One that is too wide for it lies on its side, as `print` has it.
      const lay = (w: number, h: number) => {
        const scale = Math.min(1, (desk.clientWidth - 32) / w || 1);
        page.style.cssText = `width:${w * scale}px;height:${h * scale}px`;
        sheet.style.cssText = `width:${w}px;padding:60px;transform:scale(${scale})`; // style-ok: the edges of paper
        return scale;
      };
      page.replaceChildren(sheet);
      let scale = lay(794, 1123);
      if (print.turns() && (sheet.dataset.wide !== undefined || [...sheet.querySelectorAll("table")].some((t) => t.offsetWidth > 720))) scale = lay(1123, 794);
      // A record that has no room left on the page is on the next one, not half on this one.
      const end = page.getBoundingClientRect().bottom - 60 * scale;
      for (const row of [...sheet.querySelectorAll<HTMLElement>("tbody tr,.one:not(:has(.l,img))")].slice(1)) if (row.getBoundingClientRect().bottom > end) {
        row.style.visibility = "hidden";
        // The lines of a table are its own: they would stay.
        for (const c of row.querySelectorAll<HTMLElement>("td")) c.style.borderColor = "transparent";
      }
    };
    redraw = () => {
      if (!desk.isConnected) redraw = null;
      else if (parts().length === 0) leave();
      else draw();
    };
    const leave = () => {
      redraw = null;
      ask.back();
    };

    // ---- what it does

    const saveAs = (type: "xlsx" | "csv") =>
      ui.during("Making the spreadsheet", async () => {
        const all = parts();
        const file = `${name()} ${ui.today()}.${type}`;
        const saved = type === "csv" ? ui.save(file, "text/csv;charset=utf-8", sheets.csv(all[0] as OutPart)) : ui.save(file, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", await sheets.xlsx(all));
        return () => again(`Saved as ${saved}. Look in your downloads.`);
      }, (message) => again(message, true));

    const onPaper = async () => {
      const waits: { img: HTMLImageElement; file: unknown }[] = [];
      let sheet: HTMLElement | null = null;
      await ui.during("Making the page", async () => {
        const all = parts();
        sheet = paper(all, how(), about(all), Infinity, io.file ? (img, file) => void waits.push({ img, file }) : undefined);
        for (const { img } of waits.slice(PICTURES)) img.remove();
        for (let i = 0; i < Math.min(waits.length, PICTURES); i += 8) await Promise.all(waits.slice(i, i + 8).map((w) => load(w.img, w.file)));
        return () => again(waits.length > PICTURES ? `The first ${num(PICTURES)} pictures are on the page. The others are there by name.` : "");
      }, (message) => again(message, true));
      const made = sheet as HTMLElement | null;
      if (!made) return;
      // Beside the app's page, where an app that draws its page again does not take it away.
      const away = el("div", { style: "position:fixed;top:0;left:-99999px" }, made);
      doc.documentElement.append(away);
      try {
        if ((await print(made, name())) === "saved") again("The print window did not open here, so the page is in your downloads. Open it in a browser and print it there.");
      } catch (err) {
        again(ui.said(err), true);
      } finally {
        away.remove();
      }
    };

    // ---- what there is to choose

    const fields = t ? t.fields.filter((f) => f.name !== t.title) : [];
    const summary = el("summary");
    const sum = () => {
      const off = fields.filter((f) => mine.off.has(f.name)).length;
      summary.textContent = off === 0 ? "All columns" : `${num(fields.length - off + 1)} of ${num(fields.length + 1)} columns`;
    };
    sum();
    const columns = fields.length > 0 && el("details", { open: mine.open, ontoggle: () => { mine.open = (columns as HTMLDetailsElement).open; } }, summary, el("div", {}, ...fields.map((f) => {
      const box = el("input", { type: "checkbox", checked: !mine.off.has(f.name), onchange: () => {
        if (box.checked) mine.off.delete(f.name);
        else mine.off.add(f.name);
        sum();
        draw();
      } });
      return el("label", { class: "c" }, box, el("span", {}, label(f)));
    })));
    const hows = [{ label: "As a list", value: "list" }, { label: total === 1 ? "In full" : "Each in full", value: "full" }, { label: "Each on its own page", value: "alone" }].slice(0, total === 1 ? 2 : 3) as { label: string; value: How }[];
    const what = t ? count(total, t) : `${num(total)} ${total === 1 ? "record" : "records"} in ${num(parts().length)} lists`;
    ui.show(t ? `Print or save ${t.many}` : "Print or save everything", [
      word && el("p", { class: bad ? "bad" : "", role: bad ? "alert" : "status" }, word),
      el("div", { class: "out" },
        el("div", {},
          choices.length > 1 ? el("label", {}, el("span", { class: "sub" }, "Which"), choose("Which", choices.map((c, value) => ({ label: capital(c.label), value })), at, (to) => again("", false, to))) : el("p", {}, what),
          columns,
          el("label", {}, el("span", { class: "sub" }, "On paper"), choose("On paper", hows, hows.findIndex((h) => h.value === how()), (v) => {
            mine.how = v;
            draw();
          })),
          el("p", { class: "sub" }, t ? "The spreadsheet opens in Excel, Numbers and Google Sheets. " : "The spreadsheet has one sheet for each list. It opens in Excel, Numbers and Google Sheets.", t && el("button", { type: "button", class: "link", onclick: () => void saveAs("csv") }, "Save as .csv instead"), t?.fields.some((f) => f.type === "long") && ". Notes are plain words in it."),
          t && total > 0 && el("p", { class: "sub" }, el("button", { type: "button", class: "link", onclick: () => void copy() }, are(total, "Copy it", "Copy them")), " to paste in a mail or a spreadsheet.")),
        desk),
    ], [button("Back", leave), button("Save as a spreadsheet", () => saveAs("xlsx")), button("Print or save as PDF", onPaper, "go")], true);
    draw();
  };

  /** Copies these as they would be in the file, with the columns chosen there. Answers in words, and throws them where it is refused. */
  const copyOf = async (t: TableSpec, ids: string[]): Promise<string> => {
    const now = new Map(io.rows(t.name).map((r) => [r.id, r])), off = kept.get(t.name)?.off;
    const part: OutPart = { t, fields: [...t.fields.filter((f) => f.name === t.title), ...t.fields.filter((f) => f.name !== t.title && !off?.has(f.name))], records: ids.flatMap((id) => now.get(id) ?? []) };
    try {
      await win.navigator.clipboard.writeText(sheets.tabbed(part));
    } catch {
      throw new Error(REFUSED);
    }
    return copied(part);
  };

  return { copy: copyOf, open: (ask: OutAsk) => open(ask), away: () => { redraw = null; } };
}
