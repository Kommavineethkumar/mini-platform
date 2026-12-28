// @vitest-environment happy-dom
// The blocks for everyday use of a made app (core/app/everyday.ts), run from their source as they are put in a page: adding, changing
// and removing a record in the `editor`, with Undo, finding one again with the `finder`, and drawing many with `longList`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVERYDAY_BLOCKS, EVERYDAY_NEEDS, EVERYDAY_PARTS, EVERYDAY_SIGNATURES, EVERYDAY_TEXT } from "../src/core/app/everyday";
import { blocksFor } from "../src/core/app/kit";
import { briefSystemPrompt, systemPrompt } from "../src/core/app/prompt";

type Row = Record<string, unknown> & { id: string };
interface Finder { active: boolean; apply(rows: readonly Row[]): Row[] }
interface Blocks {
  editor(table: string, record?: unknown, options?: Record<string, unknown>): HTMLDialogElement | null;
  finder(el: Element, table: string, options?: Record<string, unknown>): Finder;
  longList(el: Element, records: readonly Row[], row: (r: Row) => Element): void;
}

const TABLES = {
  clients: { one: "client", title: "name", fields: { name: "text!" } },
  Leads: {
    one: "lead",
    title: "company",
    fields: { company: "text!", stage: "choice: New | Talking | Won", value: "number", followUp: "date", hot: "yesno", client: "link!: clients", tags: "list", place: "text" },
    hidden: ["place"],
  },
};

/** The parts of Mini's records that the blocks use. */
function tables() {
  const kept: Record<string, Row[]> = {
    clients: [{ id: "c1", name: "Alder" }, { id: "c2", name: "Birch" }],
    Leads: [
      { id: "l1", company: "Nørrebro Café", stage: "New", value: 90, followUp: "2026-12-20", client: "c1", tags: ["cake", "bread"], createdAt: 1 },
      { id: "l2", company: "Atlas", stage: "Won", value: 1200, client: "c2", hot: true, createdAt: 2 },
      { id: "l3", company: "Zed 10", stage: "New", value: 300, followUp: "2026-12-04", client: "c2", createdAt: 3 },
    ],
  };
  const nameOf = (n: string) => Object.keys(kept).find((k) => k.toLowerCase() === n.toLowerCase()) ?? n;
  const updates: unknown[][] = [];
  const api = (name: string) => {
    const rows = kept[nameOf(name)] ?? [];
    return {
      all: () => rows.map((r) => ({ ...r })),
      get: (id: string) => rows.find((r) => r.id === id) ?? null,
      add: (v: Record<string, unknown>) => {
        if (!v.company) throw new Error("Company is needed.");
        const r = { ...v, id: `n${rows.length}`, createdAt: 9 } as Row;
        rows.push(r);
        return r;
      },
      update: (id: string, v: Record<string, unknown>, opened: unknown) => {
        updates.push([id, v, opened]);
        if (!v.company) throw new Error("Company is needed.");
        return Object.assign(rows.find((r) => r.id === id) as Row, v);
      },
      remove: (id: string) => rows.splice(rows.findIndex((r) => r.id === id), 1)[0] ?? null,
      restore: (r: Row) => void rows.push(r),
      total: (field: string, list: Row[]) => {
        if (field !== "value") throw new Error("No number.");
        const has = list.filter((r) => typeof r.value === "number");
        return { sum: has.reduce((n, r) => n + Number(r.value), 0), count: has.length, missing: list.length - has.length };
      },
    };
  };
  // What Mini says before it goes is tried out in app-ties.test.ts.
  const removeRecord = (name: string, id: string, done: (undo: () => void, gone: unknown) => void) => {
    const gone = api(name).remove(id) as Row;
    done(() => api(name).restore(gone), gone);
  };
  return { kept, updates, mini: { table: api, removeRecord } };
}

let t: ReturnType<typeof tables>;
let b: Blocks;
const store = new Map<string, string>();
const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
const $ = <E extends HTMLElement = HTMLElement>(css: string) => document.querySelector(css) as E;
const dialog = () => $<HTMLDialogElement>("dialog[data-mini-editor]");
const button = (name: string, from: ParentNode = document) => [...from.querySelectorAll("button")].find((n) => n.textContent === name) as HTMLButtonElement;
const set = (el: HTMLInputElement | HTMLSelectElement, value: string, event = "input") => {
  el.value = value;
  el.dispatchEvent(new Event(event, { bubbles: true }));
};
const field = (name: string) => $<HTMLInputElement>(`dialog [name="${name}"]`);
const submit = () => $("dialog form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
const undo = async () => {
  await vi.advanceTimersByTimeAsync(30);
  button("Undo").click();
};

beforeEach(() => {
  vi.useFakeTimers();
  store.clear();
  document.head.innerHTML = "";
  document.body.innerHTML = `<script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><button id="open">Open</button><div id="find"></div>`;
  t = tables();
  b = new Function("mini", "localStorage", `${blocksFor("editor(); finder(); longList();")}\nreturn { editor, finder, longList };`)(t.mini, localStorage) as Blocks;
});
afterEach(() => void vi.useRealTimers());

describe("editor", () => {
  it("keeps Save in sight under a form that is taller than the window", () => {
    const css = /miniCss\("editor", (".*")\);/.exec(blocksFor("editor();"))?.[1] ?? '""';
    expect(JSON.parse(css)).toMatch(/\.mk-edit \.mk-end\{[^}]*position:sticky;bottom:-24px/);
  });

  it("adds a record with the values it was given, and says who is told", () => {
    const onDone = vi.fn();
    b.editor("leads", { stage: "Talking", place: "map:3" }, { onDone });
    expect(dialog().open).toBe(true);
    expect($("dialog h2").textContent).toBe("New lead");
    expect(button("Remove", dialog())).toBeUndefined();
    expect(field("stage").value).toBe("Talking");
    set(field("company"), "Comet");
    submit();
    expect(dialog().open).toBe(false);
    // A field the form does not show is kept as it was given.
    expect(t.kept.Leads?.at(-1)).toMatchObject({ company: "Comet", stage: "Talking", place: "map:3" });
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ company: "Comet" }));
  });

  it("stays open with the reason when a record cannot be saved", () => {
    b.editor("leads");
    submit();
    expect(dialog().open).toBe(true);
    expect(dialog().textContent).toContain("Company is needed.");
    expect(t.kept.Leads).toHaveLength(3);
  });

  it("changes a record against the version it was opened on", () => {
    const lead = t.mini.table("leads").get("l1");
    b.editor("Leads", lead);
    expect($("dialog h2").textContent).toBe("Edit lead");
    set(field("company"), "Norrebro");
    submit();
    expect(t.updates[0]?.[0]).toBe("l1");
    expect(t.updates[0]?.[2]).toMatchObject({ id: "l1" });
    expect(t.kept.Leads?.[0]?.company).toBe("Norrebro");
  });

  it("leaves out what the app sets itself, and holds back what the app's own rule refuses", () => {
    b.editor("leads", { value: 7 }, { skip: ["value"], check: (v: Row) => (v.stage === "Won" ? "A new lead is not won yet." : "") });
    expect(dialog().querySelector('[name="value"]')).toBeNull();
    set(field("company"), "Comet");
    set(field("stage"), "Won", "change");
    submit();
    expect(dialog().textContent).toContain("A new lead is not won yet.");
    expect(t.kept.Leads).toHaveLength(3);
    set(field("stage"), "New", "change");
    submit();
    expect(t.kept.Leads?.at(-1)).toMatchObject({ company: "Comet", value: 7 });
  });

  it("removes with Undo", async () => {
    b.editor("leads", { id: "l2" });
    button("Remove", dialog()).click();
    expect(t.kept.Leads?.map((r) => r.id)).toEqual(["l1", "l3"]);
    await vi.advanceTimersByTimeAsync(30);
    expect($("[data-mini-toast]").textContent).toContain("Atlas removed");
    await undo();
    expect(t.kept.Leads?.map((r) => r.id)).toContain("l2");
  });

  it("archives with Undo, and offers to bring back what is archived", async () => {
    const at: Record<string, string> = {};
    const plain = t.mini.table;
    (t.mini as { table: unknown }).table = (n: string) => ({ ...plain(n), archivedAt: (id: string) => at[id] ?? null, archive: (id: string) => { at[id] = "2026-10-01"; return plain(n).get(id); }, unarchive: (id: string) => { delete at[id]; return plain(n).get(id); } });
    b.editor("leads", { id: "l2" });
    button("Archive", dialog()).click();
    expect(at.l2).toBeTruthy();
    expect(dialog().open).toBe(false);
    await vi.advanceTimersByTimeAsync(30);
    expect($("[data-mini-toast]").textContent).toContain("Archived: Atlas");
    b.editor("leads", { id: "l2" });
    button("Bring back", dialog()).click();
    expect(at.l2).toBeUndefined();
  });

  it("does not remove a record that others need, and says so", () => {
    b.editor("clients", { id: "c2" });
    button("Remove", dialog()).click();
    expect(t.kept.clients).toHaveLength(2);
    expect(dialog().open).toBe(true);
    expect(dialog().textContent).toContain("2 records in leads still belong to this. Move or remove them first.");
  });

  it("gives back what was typed when it was closed without saving", async () => {
    b.editor("leads");
    set(field("company"), "Half typed");
    dialog().dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(dialog().open).toBe(false);
    await undo();
    expect(dialog().open).toBe(true);
    expect(field("company").value).toBe("Half typed");
  });

  it("closes with no word when nothing was typed, and opens nothing for a record that is gone", async () => {
    b.editor("leads");
    button("Cancel").click();
    await vi.advanceTimersByTimeAsync(30);
    expect($("[data-mini-toast]")).toBeNull();
    expect(b.editor("leads", { id: "nope" })).toBeNull();
  });
});

describe("finder", () => {
  const all = () => t.mini.table("leads").all();
  const names = (f: Finder) => f.apply(all()).map((r) => r.company);
  const make = (options: Record<string, unknown> = {}) => b.finder($("#find"), "leads", options);
  const box = () => $<HTMLInputElement>('#find input[type="search"]');

  it("finds by every word, in any field and any order, whatever the accents", () => {
    const onChange = vi.fn(), f = make({ onChange });
    expect(names(f)).toEqual(["Zed 10", "Atlas", "Nørrebro Café"]);
    set(box(), "cafe CAKE");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(names(f)).toEqual(["Nørrebro Café"]);
    expect($("#find [role=status]").textContent).toBe("1 of 3");
    set(box(), "birch 1200");
    expect(names(f)).toEqual(["Atlas"]);
  });

  it("has Mini's button to select several, told what is shown and in what order; without it there is none", () => {
    make();
    expect($("#find [data-k=several]")).toBeNull();
    const key = document.createElement("button"), look = vi.fn(), several = vi.fn(() => ({ key, look }));
    document.body.insertAdjacentHTML("beforeend", '<div id="more"></div>');
    Object.assign(t.mini, { several });
    const f = b.finder($("#more"), "leads", {});
    expect(several).toHaveBeenCalledWith("Leads");
    expect($("#more").contains(key)).toBe(true);
    const shown = names(f);
    expect(look.mock.lastCall?.[0].map((r: { company: string }) => r.company)).toEqual(shown);
    set($<HTMLInputElement>('#more input[type="search"]'), "cake");
    names(f);
    expect(look.mock.lastCall?.[0]).toHaveLength(1);
  });

  it("says what it shows and where, so that a meeting can go through just that", () => {
    const listing = vi.fn();
    Object.assign(t.mini, { listing });
    const f = make();
    const shown = names(f);
    expect(listing).toHaveBeenLastCalledWith("Leads", expect.anything(), document.body);
    expect(listing.mock.lastCall?.[1].map((r: { company: string }) => r.company)).toEqual(shown);
    set(box(), "atlas");
    names(f);
    expect(listing.mock.lastCall?.[1].map((r: { company: string }) => r.company)).toEqual(["Atlas"]);
  });

  it("says when nothing matches, with one button that shows everything again", () => {
    const f = make();
    set(box(), "nowhere");
    expect(names(f)).toEqual([]);
    expect(f.active).toBe(true);
    expect($("#find [role=status]").textContent).toBe('Nothing matches "nowhere".');
    expect($(".mk-found").classList.contains("none")).toBe(true);
    button("Show all 3").click();
    expect(names(f)).toHaveLength(3);
    expect(f.active).toBe(false);
    expect($(".mk-found").hidden).toBe(true);
    set(box(), "atlas");
    expect(names(f)).toEqual(["Atlas"]);
    expect([$(".mk-found").classList.contains("none"), button("Clear").className]).toEqual([false, expect.stringContaining("quiet")]);
  });

  it("filters by a choice, a link and a yes or no", () => {
    const f = make({ by: ["stage", "client", "hot"] });
    names(f);
    const pick = (label: string) => $<HTMLSelectElement>(`#find select[aria-label="${label}"]`);
    set(pick("Stage"), "New", "change");
    set(pick("Client"), "c2", "change");
    expect(names(f)).toEqual(["Zed 10"]);
    set(pick("Stage"), "", "change");
    set(pick("Hot"), "true", "change");
    expect(names(f)).toEqual(["Atlas"]);
    set(pick("Hot"), "false", "change");
    expect(names(f)).toEqual(["Zed 10"]);
  });

  it("sorts, puts records without the value last, and remembers the order", () => {
    const f = make({ sort: "followUp" }), sort = () => $<HTMLSelectElement>('#find select[aria-label="Sort"]');
    expect(names(f)).toEqual(["Zed 10", "Nørrebro Café", "Atlas"]);
    set(sort(), "-followUp", "change");
    expect(names(f)).toEqual(["Nørrebro Café", "Zed 10", "Atlas"]);
    set(sort(), "-value", "change");
    expect(names(f)).toEqual(["Atlas", "Zed 10", "Nørrebro Café"]);
    set(sort(), "company", "change");
    expect(names(f)).toEqual(["Atlas", "Nørrebro Café", "Zed 10"]);
    document.body.insertAdjacentHTML("beforeend", '<div id="again"></div>');
    expect(names(b.finder($("#again"), "leads", { sort: "followUp" }))).toEqual(["Atlas", "Nørrebro Café", "Zed 10"]);
  });

  it("starts in the order the app asks for, also one nobody could pick yet", () => {
    const orders = () => [...$<HTMLSelectElement>('#find select[aria-label="Sort"]').options].map((x) => x.textContent), starts = (sort: string) => {
      document.querySelector("#find")?.remove();
      document.body.insertAdjacentHTML("beforeend", '<div id="find"></div>');
      return [names(make({ sort })), orders().at(-1)];
    };
    expect(starts("stage")).toEqual([["Nørrebro Café", "Zed 10", "Atlas"], "Stage, New to Won"]);
    expect(starts("-stage")).toEqual([["Atlas", "Nørrebro Café", "Zed 10"], "Stage, Won to New"]);
    expect(starts("client")).toEqual([["Nørrebro Café", "Atlas", "Zed 10"], "Client, A to Z"]);
    expect(starts("-company")).toEqual([["Zed 10", "Nørrebro Café", "Atlas"], "Company, Z to A"]);
    expect(starts("createdAt")).toEqual([["Nørrebro Café", "Atlas", "Zed 10"], "Oldest first"]);
    expect(starts("nothing here")[0]).toEqual(["Zed 10", "Atlas", "Nørrebro Café"]);
  });

  it("keeps an order the app sets itself without its name, and finds by words of records that link here", () => {
    const f = make({ sort: "-value", skip: ["value"], words: (r: Row) => (r.id === "l3" ? "lent to Priya" : "") });
    const sort = $<HTMLSelectElement>('#find select[aria-label="Sort"]');
    expect([...sort.options].map((x) => x.textContent)).toEqual(["In order", "Newest first", "Company, A to Z", "Follow up, soonest first", "Follow up, latest first"]);
    expect(names(f)).toEqual(["Atlas", "Zed 10", "Nørrebro Café"]);
    set($('#find input'), "priya");
    expect(names(f)).toEqual(["Zed 10"]);
  });

  it("goes by the name of a record that another app keeps, to find one and to sort", () => {
    // A job has no name of its own: it is called by its customer.
    const jobs = [
      { id: "j1", customer: { ref: "a", name: "Northwind" }, note: "Roof", createdAt: 3 },
      { id: "j2", customer: { ref: "b", name: "Alder & Co" }, note: "Door", createdAt: 2 },
      { id: "j3", customer: null, note: "Shed", createdAt: 1 },
    ];
    $("script[data-mini-tables]").textContent = JSON.stringify({ jobs: { one: "job", title: "customer", fields: { customer: "record: customer", note: "text" } } });
    t.kept.jobs = jobs;
    const f = b.finder($("#find"), "jobs"), notes = () => f.apply(jobs).map((r) => r.note);
    expect(notes()).toEqual(["Roof", "Door", "Shed"]);
    set(box(), "object");
    expect(notes()).toEqual([]);
    set(box(), "alder");
    expect(notes()).toEqual(["Door"]);
    set(box(), "");
    set($<HTMLSelectElement>('#find [aria-label="Sort"]'), "customer", "change");
    expect(notes()).toEqual(["Door", "Roof", "Shed"]);
  });

  it("says what a number comes to in what is shown, when it is asked to", () => {
    const f = make({ total: ["value", "company", "nothing"] }), sum = () => $("#find .mk-sum");
    names(f);
    expect(sum().textContent).toMatch(/^Total value: 1,?590( \(\d empty\))?$/);
    set(box(), "new");
    names(f);
    expect(sum().textContent).toBe("Total value: 390");
    set(box(), "nobody");
    names(f);
    expect(sum().hidden).toBe(true);
    document.body.insertAdjacentHTML("beforeend", '<div id="again"></div>');
    b.finder($("#again"), "leads", {}).apply(all());
    expect($("#again .mk-sum")).toBeNull();
  });

  it("is made once, and stays out of the way of a list of one", () => {
    const f = make();
    expect(make()).toBe(f);
    f.apply(all().slice(0, 1));
    expect($("#find").hidden).toBe(true);
    f.apply(all());
    expect($("#find").hidden).toBe(false);
  });
});

describe("with thousands of records", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, company: `Firm ${i}`, stage: i % 2 ? "Won" : "New", client: i % 3 ? "c1" : "c2", createdAt: i }) as Row);

  it("the finder looks a link's name up once for all the records that have it", () => {
    const real = t.mini.table, looked = vi.fn();
    t.mini.table = (name) => { const api = real(name); return { ...api, get: (id: string) => { looked(id); return api.get(id); } }; };
    const f = b.finder($("#find"), "leads", { by: ["client", "stage"] });
    expect(f.apply(many(3000))).toHaveLength(3000);
    looked.mockClear();
    set($("#find input"), "birch");
    expect(f.apply(many(3000))).toHaveLength(1000);
    expect(looked.mock.calls.length).toBeLessThan(10);
  });

  const li = (r: Row) => {
    const el = document.createElement("li"), open = document.createElement("button");
    open.textContent = String(r.company);
    el.append(open);
    return el;
  };
  const rows = () => [...document.querySelectorAll("#rows > *")].map((n) => n.textContent);

  it("longList draws a hundred and a button for the next, and keeps what was shown on a redraw", () => {
    document.body.insertAdjacentHTML("beforeend", '<ul id="rows"></ul>');
    b.longList($("#rows"), many(250), li);
    expect(rows()).toHaveLength(100);
    button("Show 100 more of 150").click();
    expect(rows()).toHaveLength(200);
    expect(rows()[199]).toBe("Firm 199");
    b.longList($("#rows"), many(250), li);
    expect(rows()).toHaveLength(200);
    const more = button("Show 50 more of 50");
    more.click();
    expect(rows()).toHaveLength(250);
    // The button that was pressed is gone: the first of the new rows has the keyboard.
    expect(more.hidden).toBe(true);
    // An app made before styles has no rule for hidden, so the button says it itself.
    expect(more.style.display).toBe("none");
    expect(document.activeElement?.textContent).toBe("Firm 200");
  });

  it("longList leaves the keyboard on the same record when the order changes, and draws a table's rows", () => {
    document.body.insertAdjacentHTML("beforeend", '<table><tbody id="rows"></tbody></table>');
    const row = (r: Row) => {
      const tr = document.createElement("tr"), td = document.createElement("td");
      td.append(...li(r).childNodes);
      tr.append(td);
      return tr;
    };
    b.longList($("#rows"), many(120), row);
    button("Firm 3").focus();
    b.longList($("#rows"), many(120).reverse().slice(60), row);
    expect(rows()[0]).toBe("Firm 59");
    expect(document.activeElement).toBe(button("Firm 3"));
    b.longList($("#rows"), many(120), row);
    // A button cannot stand among a table's rows: it stands under the table.
    expect($("table").nextElementSibling?.textContent).toBe("Show 20 more of 20");
  });
});

describe("what the models are told", () => {
  it("every block has its parts, a line on how to call it, and a place in the prompt", () => {
    for (const name of Object.keys(EVERYDAY_BLOCKS)) {
      // What draws rows is given them; the rest reads what the app declared.
      expect(EVERYDAY_NEEDS[name], name).toContain(name === "longList" ? "miniEl" : "miniSpec");
      expect(EVERYDAY_SIGNATURES.some((line) => line.includes(`${name}(`)), name).toBe(true);
      expect(EVERYDAY_TEXT, name).toContain(name);
    }
    expect(systemPrompt()).toContain(EVERYDAY_TEXT);
    // Source that goes inside a <script>: nothing in it may end one.
    for (const source of [...Object.values(EVERYDAY_BLOCKS), ...Object.values(EVERYDAY_PARTS)]) expect(source).not.toMatch(/<\/?(?:script|style)|`/i);
  });

  it("the plan says in everyday words what the app keeps, and works a short request out", () => {
    expect(briefSystemPrompt()).toMatch(/KEEPS: <one line for each kind of thing/);
    expect(briefSystemPrompt()).toContain("however short it is");
  });
});
