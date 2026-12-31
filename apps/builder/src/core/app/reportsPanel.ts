// "Reports" in an app that keeps records (docs/design/builder-app-reports.md): figures and charts of what it keeps, which a person
// can make, share, print and save as numbers. Mini draws it, not the model, like the Records window (recordsPanel.ts), whose look
// it has: what is worked out is in reports.ts, and this is the window.
//
// One closed function, serialised with `toString()` into a file of its own beside the page (`REPORTS_FILE`), so nothing outside
// its own body. What is printed is drawn once more in the page itself, on white, since only what is in the page can be.
import { PRINT_CSS, printer } from "./print";
import type { AppRecord, RecordsIo } from "./records";
import { WINDOW_CSS } from "./recordsPanel";
import { reportsWords } from "./reportsWords";
import { type Report, REPORT_LIMITS, type ReportLook, type ReportPart, type ReportPer, type ReportResult, type ReportRow, type ReportStore, REPORTS_NAME, type ReportSpan, reportTools, type SavedReport } from "./reports";
import { type Say, sayerSource, saidIn } from "./say";

/** The figures and charts, in the window and on paper. `$`: what they are in. */
const DRAWN = [
  "$ .figs{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:var(--sp-3)}",
  "$ .fig{display:grid;align-content:start;gap:var(--sp-1);padding:var(--sp-35);border:1px solid var(--border,currentColor);border-radius:var(--r-lg);min-width:0}",
  "$ .fig p{margin:0;overflow-wrap:anywhere}",
  "$ .fig .big{font-size:24px;font-weight:600;line-height:1.2;letter-spacing:-.01em}", // style-ok: the size of a figure, as the kit's own .stat has it
  "$ .charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));gap:var(--sp-3)}",
  "$ .card{display:grid;grid-template-columns:minmax(0,1fr);align-content:start;gap:var(--sp-3);padding:var(--sp-4);border:1px solid var(--border,currentColor);border-radius:var(--r-lg);min-width:0}",
  "$ .card h3{margin:0;font-size:inherit;font-weight:600}",
  "$ .card .sub{margin:0}",
  "$ .plot{position:relative}",
  "$ .plot svg{display:block;width:100%;height:auto;overflow:visible;direction:ltr}",
  "$ .plot svg:focus-visible{outline:2px solid var(--accent,currentColor);outline-offset:4px;border-radius:var(--r-md)}",
  "$ .grid{stroke:var(--border,currentColor);stroke-width:1}",
  "$ .tick{fill:var(--muted,currentColor);font-size:11px}", // style-ok: the ticks of a chart, as in the kit's own
  "$ .area{fill:var(--accent,currentColor);opacity:.1}",
  "$ .path{fill:none;stroke:var(--accent,currentColor);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}",
  "$ .dot{fill:var(--accent,currentColor);stroke:var(--card,Canvas);stroke-width:2}",
  "$ .col{fill:var(--accent,currentColor)}",
  "$ .dim .col:not(.on){opacity:.45}",
  "$ .bars,$ .key{display:grid;gap:var(--sp-2);margin:0;padding:0;list-style:none}",
  "$ :is(.bars,.key) li{padding:0;border:0}",
  "$ .bars{grid-template-columns:minmax(0,max-content) minmax(0,1fr)}",
  "$ .bars li{display:grid;grid-column:1/-1;grid-template-columns:subgrid;align-items:center;gap:var(--sp-3)}",
  "$ .bars .name{max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  "$ .bars .run{display:flex;align-items:center;gap:var(--sp-2);min-width:0}",
  "$ .bars i{flex:0 1 auto;height:16px;min-width:0;border-start-end-radius:var(--r-sm,4px);border-end-end-radius:var(--r-sm,4px);background:var(--accent,currentColor)}",
  "$ .bars b{flex:none;font-weight:500}",
  "$ .shares{display:grid;gap:var(--sp-3)}",
  "$ .split{display:flex;gap:var(--sp-05,2px);height:28px}",
  "$ .split i{min-width:3px}",
  "$ .split i:first-child{border-start-start-radius:var(--r-sm,4px);border-end-start-radius:var(--r-sm,4px)}",
  "$ .split i:last-child{border-start-end-radius:var(--r-sm,4px);border-end-end-radius:var(--r-sm,4px)}",
  "$ .split i:only-child{border-radius:var(--r-sm,4px)}",
  "$ .key li{display:flex;align-items:center;gap:var(--sp-2)}",
  "$ .key i{flex:none;width:10px;height:10px;border-radius:var(--r-xs,3px)}",
  "$ .key .name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  "$ .key b{font-weight:500}",
  "$ .key .part{min-width:44px;text-align:end;color:var(--muted,inherit)}",
  "$ table{width:100%;border-collapse:collapse}",
  "$ td,$ th{padding-block:var(--sp-15);padding-inline:var(--sp-3) 0;border-top:1px solid var(--border,currentColor);text-align:end;font-weight:400;vertical-align:top}",
  "$ thead th{border-top:0;color:var(--muted,inherit)}",
  "$ tr>:first-child{padding-inline-start:0;text-align:start;overflow-wrap:anywhere}",
  // Split twice: what is most is darkest, and what the rows and columns come to stands apart.
  "$ .card:has(.across){grid-column:1/-1}",
  "$ .across td{white-space:nowrap}",
  "$ .across td[style]{background:color-mix(in srgb,var(--accent,currentColor) calc(var(--much)*24%),transparent)}",
  "$ .across :is(td,th):not(:first-child){padding-inline:var(--sp-2);min-width:64px}",
  "$ .across :is(.sum,tfoot *){font-weight:600}",
].join("");

const CSS = [
  WINDOW_CSS,
  DRAWN.replaceAll("$", ".report"),
  ".report{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--sp-4)}",
  ".picks{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2)}",
  ".picks select{flex:0 1 220px;width:auto;min-width:0}",
  ".picks .b{margin-inline-start:auto}",
  ".tip{position:absolute;top:0;left:0;z-index:1;display:grid;padding:var(--sp-15) var(--sp-2);border:1px solid var(--border,currentColor);border-radius:var(--r-md);background:var(--card,Canvas);box-shadow:var(--pop-shadow,none);font-size:var(--fs-body,1em);white-space:nowrap;pointer-events:none}", // style-ok: over its own chart
  ".tip b{font-weight:600}",
  ".more{justify-self:start;min-height:28px;padding:0;border:0;background:none;color:var(--muted,inherit);font-size:var(--fs-body,1em);text-decoration:underline;text-underline-offset:3px;cursor:pointer}",
  ".more:hover{color:var(--text,inherit)}",
  // A number that opens its records looks like the number it is, until somebody is on it.
  ".n{padding:0 var(--sp-05,2px);margin:0 calc(0px - var(--sp-05,2px));border:0;border-radius:var(--r-sm,4px);background:none;font:inherit;letter-spacing:inherit;color:inherit;text-align:inherit;cursor:pointer}",
  ".n:hover,li:hover>.n,li:hover>.run>.n{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px}",
  ":is(.bars,.key) li:has(.n){cursor:pointer}",
  ".opens{cursor:pointer}",
  ".links{display:flex;flex-wrap:wrap;gap:0 var(--sp-4)}",
  ".those{gap:0;width:100%;overflow:hidden;border:1px solid var(--border,currentColor);border-radius:var(--r-lg)}",
  ".those li{padding:0}",
  ".those li+li{border-top:1px solid var(--border,currentColor)}",
  ".those button{display:flex;align-items:center;gap:var(--sp-3);width:100%;min-height:40px;padding:var(--sp-15) var(--sp-35);border:0;background:none;font:inherit;color:inherit;text-align:start;cursor:pointer}",
  ".those button:hover{background:var(--accent-soft,transparent)}",
  ".those button:focus-visible{outline-offset:-2px}",
  ".those .what{flex:1;min-width:0;overflow-wrap:anywhere}",
  ".those b{font-weight:500;font-variant-numeric:tabular-nums}",
  ".tall{max-height:260px;overflow:auto}",
  ".tall thead th{position:sticky;top:0;z-index:1;background:var(--card,Canvas)}", // style-ok: over the rows of its own table
  ".tall .across tr>:first-child{position:sticky;left:0;min-width:96px;max-width:200px;background:var(--card,Canvas)}", // style-ok: over the cells that slide under it
  ".tall .across thead tr>:first-child{z-index:2}", // style-ok: over both
  "input[type=date]{min-height:36px;padding:0 var(--sp-2);border:1px solid var(--border,currentColor);border-radius:var(--r-lg);background:var(--card,transparent);color:inherit;font:inherit}",
  ".days{display:flex;flex-wrap:wrap;gap:var(--sp-2) var(--sp-3)}",
  ".day{display:flex;align-items:center;gap:var(--sp-2)}",
  ".two>.day{display:grid;align-items:stretch;gap:var(--sp-1)}",
  "input[type=text]{width:100%;min-height:36px;padding:0 var(--sp-3);border:1px solid var(--border,currentColor);border-radius:var(--r-lg);background:var(--card,transparent)}",
  ".any{display:flex;flex-wrap:wrap;gap:var(--sp-1) var(--sp-4);max-height:132px;padding:var(--sp-2) var(--sp-3);overflow:auto;border:1px solid var(--border,currentColor);border-radius:var(--r-lg)}",
  ".any label{display:flex;align-items:center;gap:var(--sp-2);min-height:28px;min-width:0;overflow-wrap:anywhere}",
  ".parts{gap:0;width:100%;border:1px solid var(--border,currentColor);border-radius:var(--r-lg)}",
  ".parts li{display:flex;align-items:center;gap:var(--sp-1);padding:var(--sp-2);padding-inline-start:var(--sp-35)}",
  ".parts li+li{border-top:1px solid var(--border,currentColor)}",
  ".parts .what{flex:1;min-width:0;overflow-wrap:anywhere}",
  ".x:disabled{opacity:.35;cursor:default}",
  ".x svg{display:block;width:16px;height:16px}",
  "@media (max-width:480px){.picks select{flex:1 1 130px}.picks .b{margin-inline-start:0;flex:1 1 100%}.report .bars .name{max-width:110px}}",
  "@media (pointer:coarse){.x{width:44px;height:44px;padding:var(--sp-3)}.more,input:is([type=text],[type=date]),.those button{min-height:44px}td .n{padding-block:var(--sp-2)}}",
].join("");

/** On paper: in the page's own document, so what the app says about its elements is taken back first. */
const PAPER = [
  // style-ok: ink on paper. What is printed is black on white whatever theme it is shown in
  "[data-mini-report]{--card:#fff;--text:#18181b;--muted:#52525b;--border:#d4d4d8;--sp-1:4px;--sp-15:6px;--sp-2:8px;--sp-3:12px;--sp-35:14px;--sp-4:16px;--r-lg:8px;--r-md:6px;--r-sm:4px;--r-xs:3px;color:#18181b;background:#fff;print-color-adjust:exact;-webkit-print-color-adjust:exact}",
  "[data-mini-report] :not(svg,svg *,style){all:revert;box-sizing:border-box}",
  "[data-mini-report] h1{margin:0;font-size:22px;font-weight:600;line-height:1.25}", // style-ok: a heading on paper
  "[data-mini-report]>p{margin:var(--sp-1) 0 var(--sp-4);color:var(--muted)}",
  "[data-mini-report]>.figs{margin-bottom:var(--sp-3)}",
  "[data-mini-report] .sub{color:var(--muted);font-size:12px}", // style-ok: on paper
  DRAWN.replaceAll("$", "[data-mini-report]"),
  "[data-mini-report] .across :is(td,th):not(:first-child){min-width:0;padding-inline:var(--sp-1)}",
  "[data-mini-report] :is(.fig,.card){break-inside:avoid}[data-mini-report] .card:has(tr:nth-child(25)){break-inside:auto}[data-mini-report] thead{display:table-header-group}",
].join("");

interface WindowConfig { app: string; css: string; paper: string; ink: string; limits: typeof REPORT_LIMITS }
interface WindowKit { report: typeof reportTools; print: typeof printer; say: Say }

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/** The window, as the text of `REPORTS_FILE`. `code`: the app's language (language.ts `wordsFor`), or "" for English. */
export function reportsPanelSource(app: string, code = ""): string {
  const config: WindowConfig = { app, css: CSS, paper: PAPER, ink: PRINT_CSS, limits: REPORT_LIMITS };
  return `// Mini's own: figures and charts of what this app keeps, to share, print and save.\nwindow.${REPORTS_NAME}=(io)=>(${reportsPanel.toString()})(window,io,${json(config)},{report:(${reportTools.toString()}),print:(${printer.toString()}),say:${sayerSource(saidIn(reportsWords, code))}});\n`;
}

function reportsPanel(win: Window, io: RecordsIo, cfg: WindowConfig, kit: WindowKit) {
  const doc = win.document;
  const { say } = kit;
  const about = kit.report(io.tools, cfg.limits, io.tables, say);
  const print = kit.print(win, cfg.ink);
  const { num } = about;

  // ---- small things

  type Child = Node | string | null | false | undefined;
  const real = (list: Child[]) => list.filter((c): c is Node | string => c !== null && c !== false && c !== undefined && c !== "");
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith("on")) e.addEventListener(k.slice(2), v as EventListener);
      else if (typeof v === "boolean") (e as unknown as Record<string, boolean>)[k] = v;
      else if (v !== undefined) e.setAttribute(k, String(v));
    }
    e.append(...real(children));
    return e;
  };
  const svg = (tag: string, props: Record<string, string | number>, ...children: Child[]) => {
    const e = doc.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(props)) e.setAttribute(k, typeof v === "number" ? String(Math.round(v * 10) / 10) : v);
    e.append(...real(children));
    return e;
  };
  const icon = (d: string) => svg("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, svg("path", { d }));
  const button = (text: string, run: () => unknown, look = "", more: Record<string, unknown> = {}) => el("button", { type: "button", class: `b ${look}`.trim(), onclick: () => void run(), ...more }, text);
  const small = (name: string, d: string, run: () => unknown, disabled = false) => {
    const b = el("button", { type: "button", class: "x", "aria-label": name, title: name, disabled, onclick: () => void run() });
    b.append(icon(d));
    return b;
  };
  const choose = <T>(name: string, options: { label: string; value: T }[], is: (v: T) => boolean, pick: (v: T) => unknown) => {
    const select = el("select", { "aria-label": name, onchange: () => void pick((options[select.selectedIndex] as { value: T }).value) }, ...options.map((o) => el("option", {}, o.label)));
    select.selectedIndex = Math.max(0, options.findIndex((o) => is(o.value)));
    return select;
  };
  const labelled = (name: string, field: HTMLElement) => el("label", {}, el("span", { class: "sub" }, name), field);
  const said = (err: unknown) => (err instanceof Error && err.message ? say.why(err.message) : say("That did not work. Try again."));
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
  const share = new Intl.NumberFormat(undefined, { style: "percent" });
  const shown = (v: number | null) => (v === null ? say("None") : num(v));
  const LOOK: Record<ReportLook, string> = { figure: say("One figure"), bars: say("Bars"), split: say("Shares of the whole"), line: say("Line"), table: say("Table") };
  const { spanWords } = about;
  /** A day is being typed: the window is not drawn again under it. */
  let typing = false;
  /** What asks for the time: a choice, and with "Other dates…" the first and the last day. `pick` hears each change. */
  const timeOf = (name: string, now: ReportSpan, pick: (span: ReportSpan) => void): Child[] => {
    const days = about.own(now);
    const day = (label: string, side: "from" | "to") => {
      const hear = () => {
        typing = false;
        if (!days || box.value === days[side] || !box.validity.valid) return;
        days[side] = box.value;
        // Past the other one, a new stretch begins: the other day is given next, and the days between the two are not what was asked for.
        if (days.from && days.to && days.from > days.to) days[side === "from" ? "to" : "from"] = box.value;
        pick(`${days.from}..${days.to}`);
      };
      // Typed, it passes through years like 0002 and 0020: it counts once the person is done. Picked, it counts at once.
      const box: HTMLInputElement = el("input", { type: "date", min: "1900-01-01", "aria-label": label, value: days?.[side] ?? "", onkeydown: (e: Event) => { typing = true; if ((e as KeyboardEvent).key === "Enter") hear(); }, onpointerdown: () => { typing = false; }, onchange: () => { if (!typing) hear(); }, onblur: hear });
      return el("label", { class: "day" }, el("span", { class: "sub" }, label), box);
    };
    return [
      choose(name, [...about.spans.map((s) => ({ label: s.label, value: s.span as ReportSpan | null })), { label: say("Other dates…"), value: null }], (v) => (v === null ? !!days : v === now), (v) => {
        const at = about.daysOf(now);
        pick(v ?? `${at.from}..${at.to}`);
      }),
      ...(days ? [day(say("From"), "from"), day(say("To"), "to")] : []),
    ];
  };

  // ---- the window

  const host = el("div", { "data-mini-reports-window": "" });
  const shadow = host.attachShadow({ mode: "open" });
  shadow.append(el("style", {}, cfg.css));
  const heading = el("h2", { tabindex: "-1", id: "t" });
  const body = el("div", { class: "body" });
  const foot = el("footer");
  const dialog: HTMLDialogElement = el("dialog", { class: "base wide", "aria-labelledby": "t" }, el("header", {}, heading, small(say("Close"), "M6 6l12 12M18 6L6 18", () => dialog.close())), body, foot);
  shadow.append(dialog);
  // The app's own keys are for the app: nothing typed here reaches it.
  for (const type of ["keydown", "keyup", "keypress", "paste", "input", "change", "click"]) host.addEventListener(type, (e) => e.stopPropagation());

  let screen = "";
  const show = (name: string, title: string, content: Child[], buttons: Child[]) => {
    // The same screen drawn again: the keyboard stays where it was.
    const at = shadow.activeElement;
    const peers = () => Array.from(shadow.querySelectorAll<HTMLElement>("dialog button,dialog select,dialog input,dialog svg[tabindex]"));
    const place = at ? peers().indexOf(at as HTMLElement) : -1;
    const called = at?.getAttribute("aria-label");
    const top = body.scrollTop;
    heading.textContent = title;
    body.replaceChildren(...real(content));
    foot.replaceChildren(...real(buttons));
    if (screen === name) {
      const now = peers();
      if (place >= 0) (now.find((e) => called && e.getAttribute("aria-label") === called) ?? now[place])?.focus();
      body.scrollTop = top;
      return;
    }
    screen = name;
    body.scrollTop = 0;
    heading.focus();
  };

  // ---- drawing

  /** Asks which records are behind a number. Only in a report that is looked at: not on paper, and not while one is made. */
  type Which = (r: ReportResult, words: string, rows: AppRecord[]) => void;
  /** A number, which opens its records where there are some. */
  const figureOf = (tag: "b" | "span", text: string, r: ReportResult, words: string, rows: AppRecord[], which?: Which): HTMLElement =>
    which && rows.length > 0 ? el("button", { type: "button", class: "n", title: say("Show the records"), "aria-label": `${words ? `${r.title}, ${words}` : r.title}: ${text}. ${say("Show the records")}`, onclick: (e: Event) => { e.stopPropagation(); which(r, words, rows); } }, tag === "b" ? el("b", {}, text) : text) : el(tag, {}, text);
  /** The whole line of a chart does what its number does. */
  const lineTo = (r: ReportResult, x: ReportRow, which?: Which) => (which && about.behind(x).length > 0 ? { onclick: () => which(r, x.long ?? x.label, about.behind(x)) } : {});

  /** Round steps from 0 (or the lowest) to past the highest. */
  const ticks = (low: number, high: number, whole: boolean) => {
    const raw = (high - low || Math.abs(high) || 1) / 4;
    const ten = 10 ** Math.floor(Math.log10(raw));
    let step = [1, 2, 2.5, 5, 10].map((v) => v * ten).find((v) => v >= raw - 1e-9) ?? ten * 10;
    if (whole && step < 1) step = 1;
    const list = [Math.floor(low / step + 1e-9) * step];
    while ((list[list.length - 1] as number) < high - 1e-9 || list.length < 2) list.push(Number(((list[0] as number) + step * list.length).toFixed(10)));
    return list;
  };
  /** A line or upright bars over time. `live`: pointing at it and the arrow keys say one step at a time. */
  const overTime = (r: ReportResult, width: number, live: boolean, which?: Which) => {
    const rows = r.chart;
    const values = rows.map((x) => x.value).filter((v): v is number => v !== null);
    const marks = ticks(Math.min(0, ...values), Math.max(0, ...values), values.every(Number.isInteger));
    const [lo, hi] = [marks[0] as number, marks[marks.length - 1] as number];
    const tick = (v: number) => (Math.abs(v) >= 10_000 ? compact.format(v) : num(v));
    const [h, up, down] = [200, 10, 26];
    const left = Math.max(...marks.map((v) => tick(v).length)) * 6.5 + 10;
    const slot = (width - left - 6) / rows.length;
    const x = (i: number) => left + slot * (i + 0.5);
    const y = (v: number) => up + ((hi - v) / (hi - lo)) * (h - up - down);
    // One or two points are no line.
    const line = r.look === "line" && rows.length > 2;
    const pic = svg("svg", { viewBox: `0 0 ${width} ${h}`, role: "img", "aria-label": `${r.title}: ${rows.map((v) => `${v.long ?? v.label} ${shown(v.value)}`).slice(-31).join(", ")}`, ...(live ? { tabindex: "0" } : {}) });
    for (const v of marks) pic.append(svg("line", { class: "grid", x1: left, x2: width, y1: y(v), y2: y(v) }), svg("text", { class: "tick", x: left - 8, y: y(v) + 4, "text-anchor": "end" }, tick(v)));
    const size = Math.max(...rows.map((v) => v.label.length)) * 6;
    const every = Math.max(1, Math.ceil((size + 14) / slot));
    rows.forEach((v, i) => {
      if ((rows.length - 1 - i) % every === 0) pic.append(svg("text", { class: "tick", x: Math.max(size / 2, Math.min(width - (v.label.length * 6) / 2, x(i))), y: h - 6, "text-anchor": "middle" }, v.label));
    });
    const bars: Element[] = [];
    const rule = svg("line", { class: "grid", y1: up, y2: h - down });
    const dot = svg("circle", { class: "dot", r: 5 });
    if (line) {
      // Where a step has no value the line has a gap.
      let run: number[] = [];
      const draw = () => {
        const at = run.map((i) => `${x(i).toFixed(1)} ${y(rows[i]?.value ?? 0).toFixed(1)}`);
        const [a, b] = [run[0], run[run.length - 1]];
        if (a !== undefined && b !== undefined) {
          if (a === b) pic.append(svg("circle", { class: "dot", r: 5, cx: x(a), cy: y(rows[a]?.value ?? 0) }));
          pic.append(svg("path", { class: "area", d: `M${at.join("L")}L${x(b).toFixed(1)} ${y(0).toFixed(1)}L${x(a).toFixed(1)} ${y(0).toFixed(1)}Z` }), svg("path", { class: "path", d: `M${at.join("L")}` }));
        }
        run = [];
      };
      rows.forEach((v, i) => {
        if (v.value === null) draw();
        else run.push(i);
      });
      const end = run[run.length - 1];
      draw();
      if (end !== undefined) pic.append(svg("circle", { class: "dot", r: 5, cx: x(end), cy: y(rows[end]?.value ?? 0) }));
    } else
      rows.forEach((v, i) => {
        const wide = Math.max(1, Math.min(24, slot - 2));
        const [a, zero] = [x(i) - wide / 2, y(0)];
        const to = y(v.value ?? 0);
        const c = Math.min(4, wide / 2, Math.abs(zero - to));
        const way = to <= zero ? 1 : -1;
        const bar = svg("path", { class: "col", d: v.value ? `M${a.toFixed(1)} ${zero.toFixed(1)}V${(to + way * c).toFixed(1)}q0 ${-way * c} ${c} ${-way * c}h${(wide - 2 * c).toFixed(1)}q${c} 0 ${c} ${way * c}V${zero.toFixed(1)}Z` : "M0 0" });
        bars.push(bar);
        pic.append(bar);
      });
    const plot = el("div", { class: "plot" }, pic);
    if (!live) return plot;
    const tip = el("div", { class: "tip", role: "status", hidden: true });
    plot.append(tip);
    let on = -1;
    const point = (i: number) => {
      const v = rows[i];
      on = v ? i : -1;
      tip.hidden = !v;
      pic.classList.toggle("dim", !!v);
      bars.forEach((b, n) => void b.classList.toggle("on", n === i));
      rule.remove();
      dot.remove();
      if (!v) return;
      tip.replaceChildren(el("span", { class: "sub" }, v.long ?? v.label), el("b", {}, shown(v.value)));
      if (line) {
        rule.setAttribute("x1", String(x(i)));
        rule.setAttribute("x2", String(x(i)));
        pic.append(rule);
        if (v.value !== null) {
          dot.setAttribute("cx", String(x(i)));
          dot.setAttribute("cy", String(y(v.value)));
          pic.append(dot);
        }
      }
      const scale = (plot.clientWidth || width) / width;
      const side = x(i) * scale;
      tip.style.transform = `translate(${Math.round(side + (side + tip.offsetWidth + 12 > width * scale ? -tip.offsetWidth - 10 : 10))}px,0)`;
    };
    pic.addEventListener("pointermove", (e) => {
      const box = pic.getBoundingClientRect();
      point(Math.max(0, Math.min(rows.length - 1, Math.floor((((e as PointerEvent).clientX - box.left) * (width / (box.width || width)) - left) / slot))));
    });
    /** The records of the step that is pointed at. */
    const those = () => {
      const v = rows[on];
      if (which && v && about.behind(v).length > 0) which(r, v.long ?? v.label, about.behind(v));
    };
    if (which) {
      pic.setAttribute("class", "opens");
      pic.addEventListener("click", those);
    }
    pic.addEventListener("pointerleave", () => point(-1));
    pic.addEventListener("blur", () => point(-1));
    pic.addEventListener("keydown", (e) => {
      const key = (e as KeyboardEvent).key;
      const to = ({ ArrowLeft: on < 0 ? rows.length - 1 : Math.max(0, on - 1), ArrowRight: Math.min(rows.length - 1, on + 1), Home: 0, End: rows.length - 1 } as Record<string, number>)[key];
      if (key === "Enter" && on >= 0) {
        e.preventDefault();
        return those();
      }
      if (key === "Escape" && on >= 0) {
        // Only what it says goes, not the window.
        e.preventDefault();
        point(-1);
      }
      if (to === undefined) return;
      e.preventDefault();
      point(to);
    });
    return plot;
  };
  const drawBars = (r: ReportResult, which?: Which) => {
    const most = Math.max(...r.chart.map((x) => Math.abs(x.value ?? 0))) || 1;
    // The value has its own room beside the longest bar.
    return el("ul", { class: "bars", "aria-label": r.title }, ...r.chart.map((x) => {
      const fill = el("i", { "aria-hidden": "true" });
      fill.style.width = `calc((100% - ${Math.max(...r.chart.map((v) => shown(v.value).length)) + 2}ch) * ${(Math.abs(x.value ?? 0) / most).toFixed(4)})`;
      return el("li", lineTo(r, x, which), el("span", { class: "name", title: x.label }, x.label), el("span", { class: "run" }, !!x.value && fill, figureOf("b", shown(x.value), r, x.label, about.behind(x), which)));
    }));
  };
  const drawSplit = (r: ReportResult, which?: Which) => {
    const parts = r.chart.filter((x) => (x.value ?? 0) > 0);
    const whole = parts.reduce((n, x) => n + (x.value ?? 0), 0);
    const steps = [100, 74, 54, 38, 24, 12];
    const fill = (e: HTMLElement, i: number) => {
      e.style.background = `color-mix(in srgb,var(--accent) ${steps[i]}%,var(--card))`;
      return e;
    };
    return el("div", { class: "shares" },
      el("div", { class: "split", "aria-hidden": "true" }, ...parts.map((x, i) => {
        const piece = fill(el("i"), i);
        piece.style.flex = `${x.value} 1 0`;
        return piece;
      })),
      el("ul", { class: "key", "aria-label": r.title }, ...parts.map((x, i) => el("li", lineTo(r, x, which), fill(el("i", { "aria-hidden": "true" }), i), el("span", { class: "name", title: x.label }, x.label), figureOf("b", shown(x.value), r, x.label, about.behind(x), which), el("span", { class: "part" }, share.format((x.value ?? 0) / whole))))));
  };
  /** Split twice: a column for each of the second split, each cell the darker the more there is. */
  const drawAcross = (r: ReportResult, across: NonNullable<ReportResult["across"]>, which?: Which) => {
    const [head = [], ...rows] = about.lines(r);
    const feet = across.under ? rows.splice(-1) : [];
    const most = Math.max(...across.cells.flat().map((v) => Math.abs(v ?? 0)));
    const last = across.sums ? head.length - 1 : -1;
    const line = (row: (string | number)[], shade: boolean, n: number) => el("tr", {}, ...row.map((c, i) => {
      if (i === 0) return el("th", { scope: "row" }, String(c));
      const cell = el("td", i === last ? { class: "sum" } : {}, typeof c === "number" ? figureOf("span", num(c), r, `${row[0]}, ${head[i]}`, about.inside(across, n, i - 1), which) : c);
      if (shade && i !== last && typeof c === "number" && c !== 0 && most > 0) cell.style.setProperty("--much", (Math.abs(c) / most).toFixed(2));
      return cell;
    }));
    return el("table", { class: "across" }, el("thead", {}, el("tr", {}, ...head.map((h, i) => el("th", { scope: "col", ...(i === last ? { class: "sum" } : {}) }, String(h))))), el("tbody", {}, ...rows.map((row, n) => line(row, true, n))), feet.length > 0 && el("tfoot", {}, ...feet.map((row) => line(row, false, rows.length))));
  };
  const drawTable = (r: ReportResult, which?: Which) => {
    if (r.across) return drawAcross(r, r.across, which);
    const [head = [], ...rows] = about.lines(r);
    return el("table", {}, el("thead", {}, el("tr", {}, ...head.map((h) => el("th", { scope: "col" }, String(h))))), el("tbody", {}, ...rows.map((row, n) => el("tr", {}, ...row.map((c, i) => (i === 0 ? el("th", { scope: "row" }, String(c)) : el("td", {}, typeof c === "number" ? figureOf("span", num(c), r, String(row[0]), about.behind(r.rows[n] as ReportRow), which) : c)))))));
  };
  const figure = (r: ReportResult, which?: Which) => el("div", { class: "fig" }, el("p", { class: "sub" }, r.title), el("p", { class: "big" }, figureOf("span", shown(r.total), r, "", about.behind(r.rows[0] ?? r), which)), r.change && el("p", { class: "sub" }, say("{0}.", r.change)), r.notes.length > 0 && el("p", { class: "sub" }, r.notes.join(" ")));

  /** Charts whose numbers are open, by what they show. */
  const opened = new Set<string>();
  /** Puts the numbers of one chart on the clipboard, for a mail or a sheet. The button says how it went. */
  const copier = (r: ReportResult) => {
    const b: HTMLButtonElement = el("button", { type: "button", class: "more", "aria-label": `${say("Copy the numbers")}: ${r.title}`, onclick: async () => {
      let words = say("Copied");
      try {
        await win.navigator.clipboard.writeText(about.tabbed(r));
      } catch {
        words = say("That did not work. Try again.");
      }
      b.replaceChildren(el("span", { role: "status" }, words));
      setTimeout(() => { b.textContent = say("Copy the numbers"); }, 2500);
    } }, say("Copy the numbers"));
    return b;
  };
  const chart = (r: ReportResult, width: number, live: boolean, which?: Which) => {
    const card = el("div", { class: "card" }, el("h3", {}, r.title));
    const nothing = !r.rows.some((x) => x.value !== null && x.value !== 0);
    if (nothing) card.append(el("p", { class: "sub" }, say("Nothing to show for this time.")));
    else if (r.look === "table") card.append(el("div", { class: live ? "tall" : "", ...(live && (r.rows.length > 8 || r.across) ? { tabindex: "0", role: "group", "aria-label": r.title } : {}) }, drawTable(r, which)));
    else {
      const shares = r.look === "split" && !r.chart.some((x) => (x.value ?? 0) < 0);
      card.append(r.time ? overTime(r, width, live, which) : shares ? drawSplit(r, which) : drawBars(r, which));
    }
    if (r.notes.length > 0) card.append(el("p", { class: "sub" }, r.notes.join(" ")));
    if (which && !nothing && r.look === "table") card.append(copier(r));
    if (live && !nothing && r.look !== "table") {
      const table = el("div", { class: "tall", hidden: !opened.has(r.title) });
      const copy = copier(r);
      const more = el("button", { type: "button", class: "more", "aria-expanded": String(!table.hidden), onclick: () => {
        if (table.hidden) opened.add(r.title);
        else opened.delete(r.title);
        set();
      } });
      const set = () => {
        const on = opened.has(r.title);
        table.hidden = !on;
        if (on && !table.firstChild) table.append(drawTable(r, which));
        copy.hidden = !on;
        more.textContent = say(on ? "Hide the numbers" : "Show the numbers");
        more.setAttribute("aria-label", `${more.textContent}: ${r.title}`);
        more.setAttribute("aria-expanded", String(on));
      };
      set();
      card.append(which ? el("div", { class: "links" }, more, copy) : more, table);
    }
    return card;
  };
  /** What each result is of. */
  const partOf = new WeakMap<ReportResult, ReportPart>();
  const results = (r: Report) => r.parts.map((p) => {
    const got = about.result(p, r.span, io.rows, new Date(), r.without);
    partOf.set(got, p);
    return got;
  });
  /** How wide one chart is in the window: the charts are drawn for it, so that their words keep their size. */
  const roomFor = (n: number) => {
    const inner = (body.clientWidth || 640) - 48;
    return Math.max(220, Math.round((inner >= 732 && n > 1 ? (inner - 12) / 2 : inner) - 34));
  };
  const draw = (all: ReportResult[], width: number, live: boolean, which?: Which): Child[] => {
    const figures = all.filter((r) => !r.split);
    const charts = all.filter((r) => r.split);
    return [figures.length > 0 && el("div", { class: "figs" }, ...figures.map((r) => figure(r, which))), charts.length > 0 && el("div", { class: "charts" }, ...charts.map((r) => chart(r, width, live, which)))];
  };

  // ---- the reports there are

  interface Kept { id: string; report: Report; shared: boolean; by: string; mine: boolean; rev?: number; waiting?: true }
  let kept: Kept[] = [];
  /** What went wrong with reading them, in words. */
  let trouble = "";
  let at = "";
  let span: ReportSpan | null = null;
  /** The archived ones left out or not, until another report is picked: null is as the report has it. */
  let without: boolean | null = null;
  let heard: ReportStore | null = null;
  const shares = () => io.reports.shared();
  /** The workspace, and whether all of it sees what is shared or only those who may see the records. */
  const place = () => io.sharing()?.workspace ?? "";
  const some = () => io.sharing()?.readers === "Everyone who can see these records";
  const readers = () => say(some() ? "Everyone who can see these records" : "Everyone in {0}", place());
  const storeOf = (shared: boolean) => (shared ? shares() : io.reports.own);
  let asked = 0;
  const readAll = async () => {
    const mine = ++asked;
    const shared = shares();
    if (shared && heard !== shared) {
      heard = shared;
      shared.onChange(() => { if (dialog.open) void readAll(); });
    }
    let bad = "";
    const from = async (store: ReportStore | null, isShared: boolean): Promise<Kept[]> => {
      try {
        const list: SavedReport[] = store ? await store.list() : [];
        return list.flatMap((s) => {
          const report = about.read(s.value);
          return report ? [{ id: s.id, report, shared: isShared, by: s.by ?? "", mine: s.mine, ...(s.rev === undefined ? {} : { rev: s.rev }), ...(s.waiting ? { waiting: true as const } : {}) }] : [];
        });
      } catch (err) {
        bad = `${say(isShared ? "The shared reports could not be read." : "Your reports could not be read.")} ${said(err)}`;
        return kept.filter((k) => k.shared === isShared);
      }
    };
    const [own, team] = await Promise.all([from(io.reports.own, false), from(shared, true)]);
    if (mine !== asked) return;
    trouble = bad;
    kept = [...team, ...own.sort((a, b) => a.report.title.localeCompare(b.report.title))];
    if (dialog.open && screen === "view") view();
  };
  const leaveOut = (r: Report, out: boolean) => {
    if (out) r.without = true;
    else delete r.without;
  };
  /** Whether the archived ones count. An app's own lists and totals leave them out, so a report says what it does. */
  const archivedOnes = (r: Report, n: number, pick: (out: boolean) => void) => choose(say("Archived"), [{ label: say("With archived ({0})", num(n)), value: false }, { label: say("Without archived"), value: true }], (v) => v === !!r.without, pick);
  const overview = () => about.starting(io.rows, shares() !== null);
  const copyOf = (r: Report): Report => JSON.parse(JSON.stringify(r)) as Report;

  // ---- the records behind a number

  /** The ones that are shown, as they were when the number was pressed: the list stays while its records change. `top`, `from`: where in the report that was. */
  let picked: { title: string; words: string; part: ReportPart; ids: string[]; most: number; top: number; from: string } | null = null;
  /** One of them was opened in the app: the window opens on the list again. */
  let left = false;
  const MOST = 100;
  const which: Which = (r, words, rows) => {
    const part = partOf.get(r);
    if (!part) return;
    picked = { title: r.title, words, part, ids: rows.map((x) => x.id), most: MOST, top: body.scrollTop, from: shadow.activeElement?.getAttribute("aria-label") ?? "" };
    those();
  };
  const those = () => {
    const a = picked;
    const t = a && about.byName(a.part.table);
    if (!a || !t) return view();
    const ids = new Set(a.ids);
    const rows = io.rows(t.name).filter((r) => ids.has(r.id)).map((r) => io.tools.work(t, r) as AppRecord);
    const list = about.listed(a.part, rows);
    const of = a.part.of ? about.fieldOf(t, a.part.of) : undefined;
    const here = rows.filter((r) => !io.tools.old(r)).map((r) => r.id), open = new Set(here);
    const may = (what: "edit" | "remove") => io.may(what, t.name) || here.some((id) => io.may(what, t.name, id));
    /** Out of this window first: what opens may be a page of the app, which is behind it. */
    const away = (then: () => void) => {
      dialog.addEventListener("close", () => setTimeout(then, 0), { once: true });
      dialog.close();
    };
    show("those", a.words ? `${a.title}: ${a.words}` : a.title, [
      el("p", { class: "sub", role: "status" }, `${num(list.length)} ${list.length === 1 ? t.one : t.many}`),
      list.length > 0 && el("ul", { class: "those" }, ...list.slice(0, a.most).map((x) => {
        // Not in the app's own lists, and not among those "Select several" opens.
        const sub = [x.day, !open.has(x.id) && say("Archived")].filter(Boolean).join(" · ");
        const words = [el("span", { class: "what" }, x.name, !!sub && el("br"), !!sub && el("span", { class: "sub" }, sub)), of && el("b", { class: x.value === null ? "sub" : "" }, x.value === null ? say("No {0}", io.tools.say(of)) : shown(x.value ?? null))];
        return el("li", {}, el("button", { type: "button", onclick: () => away(() => { left = true; io.show?.(t.name, x.id); }) }, ...words));
      })),
      list.length > a.most && button(say("Show {0} more", num(Math.min(MOST, list.length - a.most))), () => { a.most += MOST; those(); }),
    ], [
      button(say("Back"), () => {
        picked = null;
        view();
        body.scrollTop = a.top;
        Array.from(shadow.querySelectorAll<HTMLElement>(".report button,.report svg[tabindex]")).find((e) => a.from && e.getAttribute("aria-label") === a.from)?.focus({ preventScroll: true });
      }),
      !!io.select && here.length > 1 && !io.sharing()?.problem && may("edit") && button(say("Select several"), () => away(() => io.select?.({ table: t.name, ids: list.map((x) => x.id) }))),
    ]);
  };

  // ---- the first screen: one report

  const view = (word = "", bad = false) => {
    const one = kept.find((k) => k.id === at);
    if (at && !one && !word) word = say("That report is no longer here.");
    if (!one) at = "";
    const report = { ...(one?.report ?? overview()) };
    if (span) report.span = span;
    if (without !== null) leaveOut(report, without);
    const old = about.archived(report, io.rows);
    const all = results(report);
    const names = [{ label: say("Overview"), value: "" }, ...kept.map((k) => ({ label: k.shared && k.by && !k.mine ? `${k.report.title} (${k.by})` : !k.shared && shares() ? say("{0} (only you)", k.report.title) : k.report.title, value: k.id }))];
    const may = one ? (storeOf(one.shared)?.may(one.id) ?? false) : false;
    const who = !one ? say("Mini makes this one from what {0} keeps.", cfg.app)
      : one.waiting ? say(some() ? "Only you see this report until the connection is back. Then everyone who can see these records does." : "Only you see this report until the connection is back. Then everyone in {0} does.", place())
      : one.shared ? `${say(some() ? "Everyone who can see these records sees this report." : "Everyone in {0} sees this report.", place())}${one.by && !one.mine ? ` ${say("{0} made it.", one.by)}` : ""}`
      : shares() ? say("Only you see this report.") : "";
    const text = `${spanWords(report.span)}. ${old > 0 ? `${report.without ? say("Without archived") : say("With archived ({0})", num(old))}. ` : ""}${new Date().toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" })}`;
    const file = `${cfg.app} ${report.title}`;
    const [time, ...days] = timeOf(say("Time"), report.span, (v) => { span = v; view(); });
    show("view", one ? report.title : say("Reports"), [
      word && el("p", { class: bad ? "bad" : "", role: bad ? "alert" : "status" }, word),
      trouble && el("p", { class: "bad", role: "alert" }, trouble),
      el("div", { class: "picks" },
        kept.length > 0 && choose(say("Report"), names, (v) => v === at, (v) => { at = v; span = without = null; view(); }),
        time, days.length > 0 && el("div", { class: "days" }, ...days),
        old > 0 && archivedOnes(report, old, (v) => { without = v; view(); }),
        button(say("New report"), () => begin({ title: "", span: report.span, parts: [], ...(report.without ? { without: true } : {}) }))),
      el("div", { class: "report" }, ...draw(all, roomFor(all.filter((r) => r.split).length), true, which), all.length === 0 && el("p", { class: "sub" }, say("There is nothing in this report that the app still keeps."))),
      (who || all.some((r) => r.many > 0)) && el("p", { class: "sub" }, [who, all.some((r) => r.many > 0) && say("Press a number to see its records.")].filter(Boolean).join(" ")),
    ], [
      button(say(may ? "Change" : "Make your own from this"), () => (may && one ? begin(copyOf(one.report), one) : begin({ ...copyOf(report), title: one ? report.title : "" })), "", {}),
      button(say("Save the numbers"), () => {
        save(`${fileName(`${file} ${today()}`)}.csv`, about.csv(`${cfg.app}: ${report.title}`, all, text));
        view(say("The numbers are in your downloads, as a spreadsheet."));
      }),
      button(say("Print or save as PDF"), () => onPaper(report, all, text, file), "go"),
    ]);
  };
  const today = () => {
    const d = new Date();
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  };
  const fileName = (s: string) => s.replace(/[\p{Cc}\\/:*?"<>|]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100) || say("Report");
  const save = (name: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const a = el("a", { href: url, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const onPaper = async (report: Report, all: ReportResult[], text: string, name: string) => {
    const paper = el("div", { "data-mini-report": "" }, el("style", {}, cfg.paper), el("h1", {}, `${cfg.app}: ${report.title}`), el("p", {}, text), ...draw(all, 560, false));
    // The app's own accent, which it may have set on its body.
    paper.style.setProperty("--accent", win.getComputedStyle(doc.body).getPropertyValue("--accent"));
    // Out of sight, not away: how long its lists are is worked out before it is printed.
    const away = el("div", { style: "position:fixed;top:0;left:-99999px" }, paper);
    doc.body.append(away);
    try {
      if ((await print(paper, name)) === "saved") view(say("The print window did not open here, so the report is in your downloads. Open it in a browser and print it there."));
    } catch (err) {
      view(said(err), true);
    } finally {
      away.remove();
    }
  };

  // ---- making one

  /** What is being made or changed. It stays while the window is closed. */
  let making: { was?: Kept; report: Report; shared: boolean } | null = null;
  const begin = (report: Report, was?: Kept) => {
    making = { ...(was ? { was } : {}), report, shared: was ? was.shared : (shares()?.may() ?? false) };
    edit();
  };
  const leave = (word = "", bad = false) => {
    making = null;
    view(word, bad);
  };
  const edit = (problem = "", word = "") => {
    const m = making;
    if (!m) return view();
    const { report } = m;
    const shared = shares();
    // Sharing ended meanwhile: it can still be kept by the person.
    if (!shared) m.shared = false;
    const title = el("input", { type: "text", maxlength: cfg.limits.title, placeholder: say("Weekly summary"), "aria-label": say("Name"), value: report.title, oninput: () => { report.title = title.value; } });
    const move = (i: number, by: number) => {
      const [p] = report.parts.splice(i, 1);
      if (p) report.parts.splice(i + by, 0, p);
      edit();
    };
    const keep = async () => {
      const store = storeOf(m.shared);
      const { was } = m;
      if (!report.title.trim()) {
        edit(say("Give the report a name."));
        return void (shadow.querySelector("input[type=text]") as HTMLElement | null)?.focus();
      }
      if (report.parts.length === 0) return edit(say("Add a figure or a chart first."));
      if (!store) return edit(say("The shared records are still opening."));
      const value = { ...report, title: report.title.replace(/\s+/g, " ").trim() };
      const stays = !!was && was.shared === m.shared;
      if (stays && same(was.report, value)) return leave();
      if (!stays && !m.shared && kept.filter((k) => !k.shared).length >= cfg.limits.reports) return edit(say("There is room for {0} reports of your own. Remove one you do not need.", cfg.limits.reports));
      const id = stays && was ? was.id : io.tools.id();
      go.disabled = true;
      try {
        await store.save(id, value, stays ? was?.rev : 0);
        // It went from only you to everyone, or back: the other one goes once this one is there.
        if (was && !stays) await storeOf(was.shared)?.remove(was.id, was.rev);
      } catch (err) {
        await readAll();
        return edit(said(err));
      }
      at = id;
      span = without = null;
      making = null;
      await readAll();
      // One that waits says so itself.
      view(m.shared && !kept.find((k) => k.id === id)?.waiting ? say(some() ? "Saved. Everyone who can see these records sees it." : "Saved. Everyone in {0} sees it.", place()) : say("Saved."));
    };
    const go = button(say("Save"), keep, "go");
    const [time, ...days] = timeOf(say("Time it starts with"), report.span, (v) => {
      const had = !!about.own(report.span);
      report.span = v;
      if (had !== !!about.own(v)) edit();
    });
    show("edit", say(m.was ? "Change the report" : "New report"), [
      problem && el("p", { class: "bad", role: "alert" }, problem),
      word && el("p", { role: "status" }, word),
      el("div", { class: "two" },
        labelled(say("Name"), title),
        labelled(say("Time it starts with"), time as HTMLElement), ...days,
        about.archived(report, io.rows) > 0 && labelled(say("Archived"), archivedOnes(report, about.archived(report, io.rows), (v) => { leaveOut(report, v); })),
        shared && labelled(say("Who sees it"), choose(say("Who sees it"), [...(shared.may(m.was?.shared ? m.was.id : undefined) ? [{ label: readers(), value: true }] : []), { label: say("Only me"), value: false }], (v) => v === m.shared, (v) => { m.shared = v; }))),
      el("section", {}, el("h3", {}, say("What it shows")),
        report.parts.length > 0 && el("ul", { class: "parts" }, ...report.parts.map((p, i) => {
          const name = about.titleOf(p, io.rows);
          return el("li", {}, el("div", { class: "what" }, name, el("br"), el("span", { class: "sub" }, LOOK[p.look])),
            small(say("Move up: {0}", name), "M12 19V5M6 11l6-6 6 6", () => move(i, -1), i === 0),
            small(say("Move down: {0}", name), "M12 5v14M6 13l6 6 6-6", () => move(i, 1), i === report.parts.length - 1),
            small(say("Change: {0}", name), "M4 20h4L19 9l-4-4L4 16v4zM13 7l4 4", () => part(i)),
            small(say("Take out: {0}", name), "M6 6l12 12M18 6L6 18", () => { report.parts.splice(i, 1); edit(); }));
        })),
        report.parts.length === 0 && el("p", { class: "sub" }, say("Add the figures and charts you want to look at together.")),
        report.parts.length < cfg.limits.parts && button(say("Add a figure or chart"), () => part(-1), report.parts.length === 0 ? "go" : "")),
    ], [
      m.was && button(say("Remove this report"), () => gone(m.was as Kept), "stop"),
      button(say("Cancel"), () => leave()),
      go,
    ]);
  };
  const gone = (k: Kept) =>
    show("gone", say("Remove “{0}”?", k.report.title), [el("p", {}, k.shared ? say(some() ? "It goes for everyone who can see these records. The records stay as they are." : "It goes for everyone in {0}. The records stay as they are.", place()) : say("The records stay as they are."))], [
      button(say("Keep it"), () => edit()),
      button(say("Remove"), async () => {
        try {
          await storeOf(k.shared)?.remove(k.id, k.rev);
        } catch (err) {
          await readAll();
          return edit(said(err));
        }
        at = "";
        making = null;
        await readAll();
        // For as long as this says so, it can come back.
        view();
        body.prepend(el("div", { class: "note" }, el("p", { role: "status" }, say("“{0}” was removed.", k.report.title)), button(say("Undo"), async () => {
          try {
            await storeOf(k.shared)?.save(k.id, k.report, 0);
            at = k.id;
            await readAll();
            view(say("It is back."));
          } catch (err) {
            view(said(err), true);
          }
        })));
      }, "stop"),
    ]);

  // ---- one figure or chart of it

  const part = (index: number) => {
    const m = making;
    if (!m) return view();
    // What the app is mostly about, as in Mini's own report.
    const first = overview().parts[0]?.table ?? io.tables[0]?.name ?? "";
    let p: ReportPart = index < 0 ? { table: m.report.parts[m.report.parts.length - 1]?.table ?? first, look: "figure" } : { ...(m.report.parts[index] as ReportPart) };
    /** Several values are ticked, not one picked; and how far down their list is. */
    let several = false;
    let down = 0;
    const paint = () => {
      const t = about.byName(p.table);
      if (!t) return edit();
      const set = (next: ReportPart) => {
        p = next;
        const can = about.looks(p);
        if (!can.includes(p.look)) p.look = can[0] as ReportLook;
        paint();
      };
      const measures = about.measures(t);
      const splits = about.splits(t, shares() !== null);
      const only = [...splits.filter((s) => s.by && !about.isDay(t, s.by))];
      const field = p.only?.field ?? "", any = about.asked(p.only);
      const values = p.only ? about.valuesOf(t, field, io.rows) : [];
      // One that no record has now is still what is asked for.
      for (const is of any) if (!values.some((v) => v.is === is)) values.push({ is, label: about.valueWords(t, field, is, io.rows) });
      if (any.length > 1) several = true;
      if (!p.only) several = false;
      /** Any of these. One always stays: with none ticked there is nothing to show. */
      const anyOf = el("div", { class: "any", role: "group", "aria-label": say("That is"), onscroll: () => { down = anyOf.scrollTop; } }, ...values.map((v) => {
        const on = any.includes(v.is);
        return el("label", { class: "c" }, el("input", { type: "checkbox", checked: on, disabled: on ? any.length === 1 : any.length >= cfg.limits.any, "aria-label": v.label, onchange: () => set({ ...p, only: about.onlyOf(field, on ? any.filter((is) => is !== v.is) : [...any, v.is]) }) }), el("span", {}, v.label));
      }));
      const can = about.looks(p);
      const { of: _of, average: _average, ...counted } = p;
      const { by: _by, per: _per, and: _and, ...unsplit } = p;
      const { and: _twice, ...once } = p;
      const second = splits.filter((s) => s.by && s.by !== p.by && !about.isDay(t, s.by));
      const { per: _step, ...fitting } = p;
      const { only: _only, ...every } = p;
      const PER: { label: string; value: ReportPer | undefined }[] = [{ label: say("What fits"), value: undefined }, { label: say("Day"), value: "day" }, { label: say("Week"), value: "week" }, { label: say("Month"), value: "month" }, { label: say("Year"), value: "year" }];
      const result = about.result(p, m.report.span, io.rows, new Date(), m.report.without);
      show("part", say(index < 0 ? "Add a figure or chart" : "Change it"), [
        el("div", { class: "two" },
          io.tables.length > 1 && labelled(say("About"), choose(say("About"), io.tables.map((x) => ({ label: `${x.many.charAt(0).toUpperCase()}${x.many.slice(1)}`, value: x.name })), (v) => v === p.table, (table) => set({ table, look: p.look }))),
          labelled(say("Count"), choose(say("Count"), measures.map((x) => ({ label: x.label, value: x })), (v) => v.of === p.of && !!v.average === !!p.average, (v) => set({ ...counted, ...(v.of ? { of: v.of } : {}), ...(v.average ? { average: true } : {}) }))),
          labelled(say("Split by"), choose(say("Split by"), splits.map((x) => ({ label: x.label, value: x.by })), (v) => v === p.by, (by) => set({ ...unsplit, ...(by ? { by, ...(p.and && p.and !== by ? { and: p.and } : {}) } : {}), ...(p.by && !(p.and && (!by || p.and === by)) ? {} : { look: about.looks({ ...unsplit, ...(by ? { by } : {}) })[0] as ReportLook }) }))),
          about.isDay(t, p.by) && labelled(say("One step is a"), choose(say("One step is a"), PER, (v) => v === p.per, (per) => set({ ...fitting, ...(per ? { per } : {}) }))),
          p.by && second.length > 0 && labelled(say("And by"), choose(say("And by"), [{ label: say("Nothing else"), value: undefined }, ...second.map((x) => ({ label: x.label, value: x.by }))], (v) => v === p.and, (and) => set(and ? { ...p, and } : { ...once, look: about.looks(once)[0] as ReportLook }))),
          can.length > 1 && labelled(say("Show as"), choose(say("Show as"), can.map((value) => ({ label: LOOK[value], value })), (v) => v === p.look, (look) => set({ ...p, look }))),
          only.length > 0 && labelled(say("Only those with"), choose(say("Only those with"), [{ label: say("Anything"), value: "" }, ...only.map((x) => ({ label: x.label, value: x.by as string }))], (v) => v === (p.only?.field ?? ""), (field) => set(field ? { ...every, only: { field, is: about.valuesOf(t, field, io.rows)[0]?.is ?? "" } } : every))),
          p.only && labelled(say("That is"), choose(say("That is"), [...values.map((v) => ({ label: v.label, value: v.is as string | null })), ...(values.length > 2 ? [{ label: say("Several of them…"), value: null }] : [])], (v) => (v === null ? several : !several && v === any[0]), (is) => {
            several = is === null;
            set(is === null ? p : { ...p, only: about.onlyOf(field, [is]) });
          }))),
        several && anyOf,
        el("div", { class: "report", role: "group", "aria-label": say("How it looks") }, ...draw([result], roomFor(1), true)),
      ], [
        button(say("Back"), () => edit()),
        button(say(index < 0 ? "Add" : "Done"), () => {
          if (index < 0) m.report.parts.push(p);
          else m.report.parts[index] = p;
          edit();
        }, "go"),
      ]);
      if (several) anyOf.scrollTop = down;
    };
    again = paint;
    paint();
  };

  // ---- as the records change

  let again: () => void = () => undefined;
  let due: ReturnType<typeof setTimeout> | null = null;
  const redraw = () => {
    if (!dialog.open || due) return;
    due = setTimeout(() => {
      due = null;
      if (!dialog.open) return;
      if (shares() !== heard && shares()) void readAll();
      // While a list of choices is open it would close under the person's hand, and so would a day that is being typed.
      if (typing || shadow.activeElement?.matches("select")) return;
      if (screen === "view") view();
      else if (screen === "part") again();
      else if (screen === "those") those();
    }, 250);
  };
  io.onChange(redraw);
  let wide = 0;
  win.addEventListener("resize", () => {
    if (body.clientWidth !== wide) redraw();
    wide = body.clientWidth;
  });
  // The app's own accent and surfaces: it may set them on its body, which this window is beside.
  const dress = () => {
    const look = win.getComputedStyle(doc.body);
    for (const name of ["page", "card", "border", "text", "muted", "accent", "accent-soft", "on-accent", "danger"]) host.style.setProperty(`--${name}`, look.getPropertyValue(`--${name}`));
    const mode = doc.documentElement.classList;
    host.style.colorScheme = mode.contains("dark") || (!mode.contains("light") && win.matchMedia?.("(prefers-color-scheme:dark)").matches) ? "dark" : "light";
  };
  // Mini goes light or dark while the window is open: it goes along.
  const Watch = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
  const turned = Watch ? new Watch(dress) : null;
  dialog.addEventListener("close", () => {
    turned?.disconnect();
    // One that nothing was put in is not kept.
    if (making && !making.was && !making.report.title.trim() && !making.report.parts.length) making = null;
    io.back?.();
  });

  return {
    open: () => {
      if (!host.isConnected) doc.documentElement.append(host);
      if (dialog.open) return;
      screen = "";
      dress();
      turned?.observe(doc.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
      dialog.showModal();
      wide = body.clientWidth;
      if (left && picked) those();
      else if (making) edit("", say("You were making this report. It is as you left it."));
      else view();
      left = false;
      void readAll();
    },
  };
}
