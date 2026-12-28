// biome-ignore-all lint/suspicious/noTemplateCurlyInString: pieces of an app's own script, and words that look like them
// Screens by hand (core/screensRead.ts, core/screensEdit.ts): what a page has, one added, changed, moved, renamed and taken away, and
// the pages and words that are refused.
import { describe, expect, it } from "vitest";
import { sanitize } from "../src/core/app/sanitize";
import { applyFields, readFields } from "../src/core/fieldsEdit";
import { screensOf } from "../src/core/appDetails";
import { newRow } from "../src/core/fieldRows";
import { composeApp } from "../src/core/ready/compose";
import { SPECS } from "../src/core/ready/specs";
import { applyScreens, canShow, firstShows, goesBy, KINDS, nameFor, numbersOf, screensAsk, screensChanged } from "../src/core/screensEdit";
import { type AppScreens, entriesOf, madeAbout, readScreens, type Screen, type ScreenKind, type Shows } from "../src/core/screensRead";

const page = (id: string) => composeApp(SPECS.find((s) => s.id === id) as (typeof SPECS)[number]).html;
const read = (html: string): AppScreens => { const got = readScreens(html); if (!got) throw new Error("not read"); return got; };
const done = (html: string, to: readonly Screen[]): string => { const got = applyScreens(html, to); if ("problem" in got) throw new Error(got.problem); expect(sanitize(got.html).html).toBe(got.html); return got.html; };
const problem = (html: string, to: readonly Screen[]): string => { const got = applyScreens(html, to); return "problem" in got ? got.problem : ""; };
const add = (html: string, shows: Shows, name = "New one"): string => done(html, [...read(html).screens, { id: "new-1", name, shows }]);
const tabs = (html: string) => read(html).screens.map((s) => s.name);
const script = (html: string) => { const s = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ""; new Function(s); return s; };

describe("reading", () => {
  it.each(SPECS.map((s) => [s.id, s] as const))("%s has the screens it was written with", (id, spec) => {
    const got = read(page(id));
    const views = Object.values(spec.views);
    if (views.length > 1) expect(got.screens.map((s) => s.name)).toEqual(views.map((v) => v.label));
    expect(got.screens.map((s) => [s.shows.kind, s.shows.table, s.own])).toEqual(views.map((v) => [v.kind, v.table, true]));
    expect(got.tables[0]?.name).toBe(spec.main);
  });
  it("is null for a page that draws its screens in a way of its own", () => {
    const html = page("tracker");
    for (const [a, b] of [
      ["const VIEWS = {", "const VIEWS = { ...more,"], ["\nconst VIEWS = {", "\nconst SCREENS = {"], ['data-view="week"', 'data-view="weeks"'],
      ['data-tab="week"', 'data-tab="other"'], ["DRAW[v.kind](view, v)", "paint(view, v)"], ['kind: "board", table', 'kind: KIND, table'],
    ] as const) { expect(html).toContain(a); expect(readScreens(html.replace(a, b)), a).toBeNull(); }
    expect(readScreens("<main></main>")).toBeNull();
    expect(applyScreens("<main></main>", [])).toHaveProperty("problem");
  });
  it("reads entries past strings, templates, patterns and comments", () => {
    const src = 'x = { a: "}", b: (r) => `${r.a ? `{${r.b}` : "}"},`, /* , } */ c: /[/},]/.test(z) && 4 / 2, "d": { e: [1, 2] }, // , last\n };';
    const got = entriesOf(src, 4);
    expect(got).toBeNull(); // a comment after the last comma belongs to nothing
    const ok = entriesOf(src.replace(" // , last\n", ""), 4);
    expect(ok?.entries.map((e) => e.key)).toEqual(["a", "b", "c", "d"]);
    expect(src.replace(" // , last\n", "").slice(ok?.end)).toBe(";");
  });
});

describe("a new screen", () => {
  it.each(SPECS.map((s) => [s.id] as const))("of every kind goes into %s", (id) => {
    const html = page(id);
    const { screens, tables } = read(html);
    const all = tables.flatMap((t) => KINDS.filter((k) => canShow(k.kind, t)).map((k) => firstShows(k.kind, t)));
    let out = html;
    for (const [i, shows] of all.slice(0, 12 - screens.length).entries()) out = add(out, shows, `Extra ${i}`);
    expect(read(out).screens.slice(screens.length).map((s) => s.shows)).toEqual(all.slice(0, 12 - screens.length));
    script(out);
    expect(readFields(out)?.byHand).toBe(true);
    // The screens that came with the app are as they were.
    expect(read(out).screens.slice(0, screens.length)).toEqual(screens);
  });
  it("shows some of the records: the words of a choice, yes or no, or a date that is near", () => {
    const html = page("tracker");
    const words = add(html, { kind: "list", table: "projects", by: "status", only: ["In progress", "Done"] }, "Two");
    expect(read(words).screens.at(-1)?.shows).toEqual({ kind: "list", table: "projects", by: "status", only: ["In progress", "Done"] });
    expect(words).toContain("Projects marked In progress or Done show here.");
    const near = add(words, { kind: "list", table: "tasks", date: "due", days: 14 }, "Near");
    const no = add(near, { kind: "list", table: "tasks", by: "done", only: [false] }, "To do");
    expect(read(no).screens.slice(-2).map((s) => s.shows)).toEqual([{ kind: "list", table: "tasks", date: "due", days: 14 }, { kind: "list", table: "tasks", by: "done", only: [false] }]);
    expect(Object.fromEntries(madeAbout(no))).toEqual({ two: "Projects whose Status is In progress or Done", near: "Tasks with Due in the next 14 days", toDo: "Tasks whose Done is no" });
    // The map and About this app say what it shows, though no plan does.
    expect(screensOf({ html: no, turns: [], head: -1 }).at(-1)).toEqual({ name: "To do", about: "Tasks whose Done is no" });
  });
  it("gives an app of one screen its tabs, and takes them away with the last but one", () => {
    // Every ready-made app has two screens or more, so this is the shopping list with its first one only.
    const spec = SPECS.find((s) => s.id === "shopping") as (typeof SPECS)[number];
    const html = composeApp({ ...spec, views: Object.fromEntries(Object.entries(spec.views).slice(0, 1)) }).html;
    expect(html).not.toContain('class="view-tabs"');
    const two = add(html, { kind: "list", table: "items" }, "Everything");
    expect(two).toContain('<nav class="view-tabs" role="tablist" aria-label="Views">');
    expect(tabs(two)).toEqual(["Things", "Everything"].map((_, i) => tabs(two)[i]));
    const one = done(two, read(two).screens.slice(0, 1));
    expect(one).toMatch(/<nav class="view-tabs"[^>]* hidden>/);
    expect(read(one).screens).toHaveLength(1);
    // Without the line to type into, its listener is not in the way.
    const other = done(two, read(two).screens.slice(1));
    expect(other).toContain('$("quick-form")?.addEventListener(');
    expect(other).not.toContain('id="quick-form"');
  });
  it("says money where the app does", () => {
    const html = page("budget"), { tables } = read(html);
    const t = tables.find((x) => numbersOf(x).length && canShow("summary", x)), sum = numbersOf(t)[0]?.id ?? "";
    expect(add(html, { ...firstShows("summary", t as (typeof tables)[number]), sum })).toMatch(new RegExp(`sum: "${sum}", money: true`));
  });
});

describe("words a person types", () => {
  const NASTY = ['Say "hi" & \'bye\'', "</script><script>alert(1)</script>", "`${alert(1)}`", "<b>Bold</b> \\ back\\slash", "$& $1 $`", "Приветствие", "日程", "constructor", "record", "</nav></section>"];
  it.each(NASTY)("%s is a name like any other", (name) => {
    const html = page("tracker");
    const out = add(html, { kind: "list", table: "tasks" }, name);
    expect(tabs(out).at(-1)).toBe(name.slice(0, 40).trim());
    script(out);
    expect(out.match(/<script\b/g)).toHaveLength((html.match(/<script\b/g) ?? []).length);
    const renamed = done(html, read(html).screens.map((s, i) => (i ? s : { ...s, name })));
    expect(tabs(renamed)[0]).toBe(name.slice(0, 40).trim());
    expect(script(renamed)).toBe(script(html));
  });
  it("cuts a very long name and never through a letter", () => {
    expect(tabs(add(page("tracker"), { kind: "list", table: "tasks" }, "x".repeat(500))).at(-1)).toHaveLength(40);
    expect(tabs(add(page("tracker"), { kind: "list", table: "tasks" }, `${"x".repeat(39)}🙂🙂`)).at(-1)).toBe("x".repeat(39));
  });
  it("keeps a choice's words apart from the script, whatever they are", () => {
    const html = page("tracker"), now = readFields(html)?.tables ?? [];
    const words = ['It\'s "on"', "a `b` ${c}", "x\\y", "$&"];
    const got = applyFields(html, now.map((t) => (t.name === "projects" ? { ...t, rows: [...t.rows, newRow("Mood", "choice", words)] } : t)));
    if (!("html" in got)) throw new Error(got.problem);
    // One a model wrote, which the panel would not take.
    const odd = got.html.replace("| $&", () => "| $& | \\u003c/script> x");
    // The declaration takes the angle brackets out as it is read.
    const all = [...words, "/script x"];
    const out = add(odd, { kind: "list", table: "projects", by: "mood", only: all }, "Moods");
    expect(read(out).screens.at(-1)?.shows.only).toEqual(all);
    script(out);
  });
});

describe("the screens that are there", () => {
  const html = page("tracker"), { screens } = read(html);
  it("change their order, and the first is the one the app opens on", () => {
    const out = done(html, [...screens].reverse());
    expect(tabs(out)).toEqual(["This week", "Projects", "Board"]);
    expect(out).toMatch(/data-view="week" aria-selected="true"/);
    expect(out).toMatch(/<section data-tab="week" id="week">/);
    expect(out).toMatch(/<section data-tab="board" id="board" hidden>/);
    expect(script(out)).toMatch(/const VIEWS = \{\n {2}week: /);
    expect(done(out, [...read(out).screens].reverse())).toBe(done(html, screens.map((s) => ({ ...s }))));
  });
  it("go, but never the last one", () => {
    const out = done(html, screens.slice(1));
    expect(tabs(out)).toEqual(["Projects", "This week"]);
    expect(out).not.toMatch(/data-tab="board"|board: \{/);
    script(out);
    expect(problem(html, [])).toMatch(/at least one/);
  });
  it.each(SPECS.map((s) => [s.id] as const))("each of %s can go", (id) => {
    const h = page(id), all = read(h).screens;
    if (all.length > 1) for (const s of all) script(done(h, all.filter((x) => x !== s)));
  });
  it("stay when the app opens them from somewhere else", () => {
    const used = html.replace("\ndraw();", '\nif (location.hash) show("week");\ndraw();');
    expect(used).not.toBe(html);
    expect(problem(used, screens.filter((s) => s.id !== "week"))).toMatch(/opens “This week”/);
  });
  it("a board or a calendar that came with the app goes by another field", () => {
    const now = readFields(html)?.tables ?? [];
    const more = applyFields(html, now.map((t) => (t.name === "projects" ? { ...t, rows: [...t.rows, newRow("Size", "choice", ["Small", "Large"])] } : t)));
    if (!("html" in more)) throw new Error(more.problem);
    const out = done(more.html, read(more.html).screens.map((s) => (s.id === "board" ? { ...s, shows: { ...s.shows, by: "size" } } : s)));
    expect(read(out).screens[0]).toMatchObject({ own: true, shows: { kind: "board", by: "size" } });
    expect(script(out)).toContain("r.owner, r.due && nearWords(r.due)");
    const leave = page("leave"), month = read(leave).screens.find((s) => s.shows.kind === "month") as Screen;
    const other = goesBy("month", read(leave).tables.find((t) => t.name === month.shows.table)).find((f) => f.id !== month.shows.date);
    if (!other) throw new Error("no other date");
    const moved = done(leave, read(leave).screens.map((s) => (s === month || s.id === month.id ? { ...s, shows: { ...s.shows, date: other.id } } : s)));
    expect(script(moved)).toContain(`day: (date) => ({ ${other.id}: date })`);
  });
  it("one made by hand can show something else", () => {
    const out = add(html, { kind: "board", table: "projects", by: "status" }, "Second");
    const next = done(out, read(out).screens.map((s) => (s.name === "Second" ? { ...s, shows: { kind: "soon", table: "tasks", date: "due", days: 7 } } : s)));
    expect(read(next).screens.at(-1)).toEqual({ id: "second", name: "Second", shows: { kind: "soon", table: "tasks", date: "due", days: 7 } });
    expect(next).toContain('id="second-list"');
    expect(next).not.toContain('id="second-board"');
  });
  it("changes nothing when nothing changed", () => {
    expect(applyScreens(html, screens)).toEqual({ html });
    expect(screensChanged(screens, screens)).toBe(false);
  });
});

describe("what does not work is said in words", () => {
  const html = page("tracker"), { screens, tables } = read(html);
  const with_ = (s: Partial<Screen>) => [...screens, { id: "new-1", name: "More", shows: { kind: "list", table: "tasks" } as Shows, ...s }];
  it.each([
    [{ name: "  " }, /Give the screen a name/], [{ name: "board" }, /Two screens are called/],
    [{ shows: { kind: "board", table: "tasks", by: "due" } }, /Pick what/], [{ shows: { kind: "month", table: "projects" } }, /Pick what/],
    [{ shows: { kind: "list", table: "projects", by: "status", only: [] } }, /Pick which projects/], [{ shows: { kind: "list", table: "projects", date: "status", days: 7 } }, /Pick the date/],
    [{ shows: { kind: "summary", table: "projects", by: "status", sum: "owner" } }, /adds up/], [{ shows: { kind: "list", table: "nothing" } }, /Pick what/],
  ] as [Partial<Screen>, RegExp][])("%j", (s, says) => { expect(problem(html, with_(s))).toMatch(says); });
  it("and no more than twelve", () => {
    expect(problem(html, Array.from({ length: 13 }, (_, i) => ({ id: `n${i}`, name: `S ${i}`, shows: { kind: "list", table: "tasks" } as Shows })))).toMatch(/12 screens/);
  });
  it("names them by what they show, never two the same", () => {
    const name = (kind: ScreenKind, more: Partial<Shows> = {}, others = tabs(html)) => nameFor({ kind, table: "tasks", ...more }, tables, others);
    expect([name("list"), name("board"), name("month"), name("soon"), name("list", { by: "status", only: ["Late"] })]).toEqual(["All tasks", "Board: tasks", "Calendar", "Coming up", "Late"]);
    expect(name("board", {}, ["Board", "Board: tasks", "Board 2"])).toBe("Board 3");
  });
  it("tells the chat what was done", () => {
    const to = [{ ...(screens[1] as Screen), name: "All of them" }, screens[0] as Screen, { id: "new", name: "Late", shows: { kind: "list", table: "tasks", date: "due", days: 7 } as Shows }];
    expect(screensAsk(read(html), to)).toBe("Change its screens: rename Projects to All of them; add Late, tasks with Due in the next 7 days; remove This week; change their order");
  });
});

describe("with Fields", () => {
  const html = add(page("tracker"), { kind: "list", table: "projects", by: "status", only: ["In progress"] }, "Going well");
  const change = (to: (r: ReturnType<typeof newRow>) => ReturnType<typeof newRow>) => applyFields(html, (readFields(html)?.tables ?? []).map((t) => ({ ...t, rows: t.rows.map((r) => (t.name === "projects" && r.id === "status" ? to(r) : r)) })));
  it("follows a word that is called something else", () => {
    const got = change((r) => ({ ...r, options: r.options?.map((o) => (o.word === "In progress" ? { ...o, word: "It's fine" } : o)) }));
    if (!("html" in got)) throw new Error(got.problem);
    expect(read(got.html).screens.at(-1)?.shows.only).toEqual(["It's fine"]);
    expect(got.html).toContain("Projects marked It's fine show here.");
  });
  it("keeps a field that a screen goes by", () => {
    const rows = (h: string) => readFields(h)?.tables.find((t) => t.name === "tasks")?.rows.find((r) => r.id === "due")?.stays;
    expect(rows(add(html, { kind: "month", table: "tasks", date: "due" }))).toBe("A screen goes by it");
  });
});
