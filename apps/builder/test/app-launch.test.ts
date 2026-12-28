// @vitest-environment node
// An app's tables in Mini's launcher and search (core/app/launch.ts): what the manifest gains, and the screens its worker
// answers, run from the package's own text and held to the rules Mini draws them by (sdk/types/launcher.ts).
import { checkLauncherScreen, type LauncherItem } from "@mini/sdk";
import { launcherActionAllowed, launcherProblem, launcherSearchOf, readLauncherScreen } from "@mini/types/launcher";
import { describe, expect, it } from "vitest";
import { busiestFirst, LAUNCH_LIMITS } from "../src/core/app/launch";
import { readCatalog } from "../src/core/app/crossApp";
import { tablesOf } from "../src/core/app/records";
import { surfaceNotes } from "../src/core/app/surfaces";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import type { Draft } from "../src/core/types";
import { manifestProblems } from "../src/core/validate";
import { unzipStored } from "../src/core/zip";

const TABLES = {
  customers: { one: "customer", title: "name", fields: { name: "text!", email: "email", site: "url", stage: "choice: New | Regular | Away", vip: "yesno", birthday: "date", tags: "list", notes: "long", photo: "file" } },
  orders: { one: "order", title: "what", fields: { what: "text!", customer: "link: customers", price: "number", due: "datetime" } },
};
const page = (tables: unknown, script = 'const customers = mini.table("customers"), orders = mini.table("orders");') =>
  `<!doctype html><html><head><title>Shop</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script><script>${script}</script></body></html>`;
const draft = (html = page(TABLES), more: Partial<Draft> = {}): Draft =>
  ({ ...draftOf("live"), id: "com.acme.shop", name: "Shop", teamKey: "k3y9k3y9", app: { html, header: { name: "Shop", description: "Customers", icon: "users", permissions: [] }, turns: [], head: 0 }, ...more }) as unknown as Draft;
type Manifest = { launcher?: { commands: Array<Record<string, unknown>>; search?: string }; actions: Array<Record<string, unknown>> };
const manifest = (d = draft()) => draftToManifest(d) as unknown as Manifest;

/** The worker as the host reads it, over one pretend storage. */
type Room = (name: string) => object;
function worker(kv: Map<string, unknown>, d = draft(), room?: Room) {
  const text = unzipStored(installPackage(d))["worker.js"] ?? "";
  const table = new Function(`return ${text.replace(/^\/\/.*\nexport default /, "").replace(/;\s*$/, "")}`)() as Record<string, (i: unknown, c: unknown) => Promise<any>>;
  const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const cap = async (c: string, op: string, args: Record<string, any> = {}) => {
    if (c === "collab.room") return room ? room(args.room) : { live: false };
    const keys = [...kv.keys()].filter((k) => k.startsWith(String(args.prefix ?? ""))).sort();
    if (op === "getPrefix") return { entries: keys.slice(0, args.limit).map((key) => ({ key, value: copy(kv.get(key)) })) };
    if (op === "list") return { keys };
    if (op === "get") return { value: copy(kv.get(args.key)) };
    if (op === "getMany") return { values: Object.fromEntries(args.keys.filter((k: string) => kv.has(k)).map((k: string) => [k, copy(kv.get(k))])) };
    if (op === "set") kv.set(args.key, copy(args.value));
    if (op === "delete") kv.delete(args.key);
    if (op === "deleteMany") for (const k of args.keys) kv.delete(k);
    if (op === "setMany") for (const [k, v] of Object.entries(args.entries)) kv.set(k, copy(v));
    return { ok: true };
  };
  const run = (id: string, input: unknown = {}, kind?: string) => {
    const fn = table[`com.acme.shop.${id}.v1`];
    if (!fn) throw new Error(`no action ${id}`);
    return fn(input, { cap, ...(kind ? { actor: { kind } } : {}) });
  };
  /** A screen as the launcher reads it: every row it was sent has to be one Mini draws. */
  const screen = async (input: unknown = {}) => {
    const out = await run("launcher.records", input);
    expect(checkLauncherScreen(out)).toBeNull();
    const read = readLauncherScreen(out).screen;
    if (read?.screen !== "list") throw new Error("not a list");
    const items = read.sections.flatMap((s) => s.items);
    for (const it of items) for (const a of it.actions ?? []) expect(launcherActionAllowed(manifest(d), a), `${it.title}: ${a.title}`).toBe(true);
    return { ...read, items };
  };
  return { run, screen };
}
const rec = (id: string, fields: object, updatedAt = 1) => ({ id, createdAt: 1, updatedAt, ...fields });
const seed = () => new Map<string, unknown>([
  ["tb:customers:c1", rec("c1", { name: "Bo Lind", email: "bo@lind.example", site: "https://lind.example/", stage: "Regular", vip: true, birthday: "1990-04-02", tags: ["wedding", "roses"], notes: "Likes white roses.\nCall after five.", photo: { id: "abcdefgh", name: "bo.jpg", type: "image/jpeg", size: 9 } }, 5)],
  ["tb:customers:c2", rec("c2", { name: "Zoë Marchetti", stage: "New" }, 9)],
  ["tb:orders:o1", rec("o1", { what: "Table roses", customer: "c1", price: 340, due: "2027-01-08T09:30" }, 3)],
]);
const byTitle = (items: LauncherItem[], title: string) => items.find((i) => i.title === title);
const titles = (it?: LauncherItem) => it?.actions?.map((a) => a.title);

describe("the commands and the search in the manifest", () => {
  it("a table gives a search and a form to add one, in words from the declaration, and Mini takes the manifest", () => {
    const m = manifest();
    expect(manifestProblems(m as never)).toEqual([]);
    expect(launcherProblem(m)).toBeNull();
    expect(m.launcher?.commands.map((c) => [c.id, c.title, c.mode, c.action, c.input ?? null])).toEqual([
      ["search-customers", "Search customers", "screen", "com.acme.shop.launcher.records.v1", { table: "customers" }],
      ["add-customers", "Add a customer", "run", "com.acme.shop.customers.add.v1", null],
      ["search-orders", "Search orders", "screen", "com.acme.shop.launcher.records.v1", { table: "orders" }],
      ["add-orders", "Add an order", "run", "com.acme.shop.orders.add.v1", null],
    ]);
    expect(launcherSearchOf(m)).toEqual({ action: "com.acme.shop.launcher.records.v1", title: expect.any(String) });
    expect(m.actions.find((a) => a.id === launcherSearchOf(m)?.action)).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(surfaceNotes({ html: page(TABLES) }).join(" ")).toContain("look for its records from Mini's search");
  });

  it("an app without tables has neither, and no other app is offered the action", () => {
    const plain = manifest(draft("<!doctype html><html><head><title>Shop</title></head><body><script>localStorage.setItem('app:x','1')</script></body></html>"));
    expect(plain.launcher).toBeUndefined();
    expect(readCatalog(manifest().actions.map((a) => ({ ...a, appName: "Shop" })) as never).map((a) => a.id)).toEqual(["com.acme.shop.customers.list.v1", "com.acme.shop.orders.list.v1"]);
  });

  it("at most six, the tables the script works with most first, and one that searches all of them", () => {
    const names = ["rooms", "guests", "stays", "bills", "notes"];
    const tables = Object.fromEntries(names.map((n) => [n, { one: n.slice(0, -1), title: "t", fields: { t: "text!" } }]));
    const script = `const rooms = mini.table("rooms"), stays = mini.table("stays"), bills = mini.table("bills"); mini.table("guests"); mini.table("notes"); stays.all(); stays.add({}); stays.get(1); bills.all(); bills.all(); rooms.all();`;
    const html = page(tables, script), m = manifest(draft(html));
    expect(busiestFirst(tablesOf(html), html).map((t) => t.name)).toEqual(["stays", "bills", "rooms", "guests", "notes"]);
    expect(m.launcher?.commands.map((c) => c.title)).toEqual(["Search stays", "Add a stay", "Search bills", "Add a bill", "Search rooms", "Search everything in Shop"]);
    expect(launcherProblem(m)).toBeNull();
  });

  it("asks for a name where the table itself demands nothing, or the command would keep an empty record", () => {
    const m = manifest(draft(page({ ideas: { one: "idea", title: "text", fields: { text: "text", votes: "number", kind: "choice: A | B" } } }, 'mini.table("ideas");')));
    expect(m.launcher?.commands[1]).toMatchObject({ title: "Add an idea", arguments: [{ name: "text", title: "Text", required: true }, { name: "votes", title: "Votes" }] });
    expect(launcherProblem(m)).toBeNull();
  });

  it("hostile words in the declaration or the name still make titles Mini takes", () => {
    const m = manifest(draft(page({ things: { one: "\u202eth\u200bing", many: "\u2800\u3164", title: "a", fields: { a: "text!" } }, boxes: { one: "😀".repeat(30), title: "a", fields: { a: "text!" } } }, 'mini.table("things"); mini.table("boxes");')));
    expect(launcherProblem(m)).toBeNull();
    expect(m.launcher?.commands.slice(0, 2).map((c) => c.title)).toEqual(["Search things", "Add a thing"]);
    // Half a character would not survive the host's JSON.
    expect(JSON.stringify(m.launcher)).not.toMatch(/\\ud[89a-f]/i);
  });
});

describe("the screen of one table", () => {
  it("shows each record with a second line, tags, every field in words and what can be done with it", async () => {
    const { screen } = worker(seed());
    const s = await screen({ table: "customers" });
    // The newest change first.
    expect(s.items.map((i) => i.title)).toEqual(["Zoë Marchetti", "Bo Lind"]);
    const bo = byTitle(s.items, "Bo Lind");
    expect(bo).toMatchObject({ subtitle: "bo@lind.example · https://lind.example/ · Birthday 2 April 1990", tags: [{ text: "Regular" }, { text: "Vip" }] });
    expect(bo?.detail).toEqual({
      text: "Likes white roses.\nCall after five.",
      facts: [["Email", "bo@lind.example"], ["Site", "https://lind.example/"], ["Stage", "Regular"], ["Vip", "Yes"], ["Birthday", "2 April 1990"], ["Tags", "wedding, roses"], ["Photo", "bo.jpg"]].map(([label, value]) => ({ label, value })),
    });
    expect(titles(bo)).toEqual(["Open customer", "Edit customer", "Mark as New", "Mark as Away", "Mark as not vip", "Copy name", "Copy email", "Open site", "Delete customer"]);
    expect(bo?.actions?.[0]).toMatchObject({ do: "open", view: "main", params: { table: "customers", record: "c1" } });
    expect(bo?.actions?.find((a) => a.title === "Delete customer")).toMatchObject({ do: "run", tone: "danger", action: "com.acme.shop.customers.remove.v1", input: { id: "c1" } });
  });

  it("says a long text in plain words, finds it by them and by where a link goes, and edits what was typed", async () => {
    const notes = "# Wedding\n- white roses\n- [the plan](https://plan.example/hall)";
    const { screen } = worker(new Map([["tb:customers:c", rec("c", { name: "Asha", notes })]]));
    const [asha] = (await screen({ table: "customers" })).items;
    expect((asha?.detail as { text: string } | undefined)?.text).toBe("Wedding\n\u2022 white roses\n\u2022 the plan");
    expect(asha?.actions?.find((a) => a.do === "form")).toMatchObject({ input: { notes } });
    for (const query of ["wedding roses", "plan.example"]) expect((await screen({ table: "customers", query })).items[0]?.title).toBe("Asha");
  });

  it("names what a record belongs to, and gives the form that name", async () => {
    const { screen } = worker(seed());
    const [order] = (await screen({ table: "orders" })).items;
    expect(order).toMatchObject({ title: "Table roses", subtitle: "Bo Lind · Price 340 · Due 8 January 2027 at 09:30" });
    expect(order?.actions?.find((a) => a.do === "form")).toMatchObject({ action: "com.acme.shop.orders.update.v1", input: { id: "o1", what: "Table roses", customer: "Bo Lind", price: 340 } });
  });

  it("finds by any word, whatever its accents, the named ones first, and offers to add what is not there", async () => {
    const { screen } = worker(seed());
    expect((await screen({ table: "customers", query: "zoe" })).items.map((i) => i.title)).toEqual(["Zoë Marchetti", "Add “zoe” as a customer"]);
    expect((await screen({ table: "orders", query: "lind roses" })).items[0]?.title).toBe("Table roses");
    // A name that is there is not offered again.
    expect((await screen({ table: "customers", query: "bo lind" })).items.map((i) => i.title)).toEqual(["Bo Lind"]);
    const [add] = (await screen({ table: "customers", query: "Ada" })).items;
    expect(add?.actions).toMatchObject([{ do: "form", action: "com.acme.shop.customers.add.v1", input: { name: "Ada" } }]);
    expect((await screen({ table: "orders", query: "nothing" })).empty?.title).toBe("No orders match");
  });

  it("what the actions are given is what the table's own actions take", async () => {
    const kv = seed(), { run, screen } = worker(kv);
    const bo = byTitle((await screen({ table: "customers" })).items, "Bo Lind");
    const input = (title: string) => (bo?.actions?.find((a) => a.title === title) as { input: object } | undefined)?.input;
    await run("customers.update", input("Mark as Away"));
    expect(kv.get("tb:customers:c1")).toMatchObject({ stage: "Away", vip: true });
    await run("customers.update", input("Edit customer"));
    expect(kv.get("tb:customers:c1")).toMatchObject({ stage: "Regular", tags: ["wedding", "roses"], birthday: "1990-04-02" });
    // An emptied box of the form arrives as nothing, and takes the value away.
    await run("customers.update", { id: "c1", email: "", birthday: null, tags: null, vip: false });
    expect(kv.get("tb:customers:c1")).toMatchObject({ email: "", birthday: null, tags: [], vip: false });
    await run("customers.remove", input("Delete customer"));
    expect(kv.has("tb:customers:c1")).toBe(false);
  });

  it("goes on page by page and never over Mini's limit, however long the records are", async () => {
    const kv = new Map<string, unknown>();
    for (let i = 0; i < 95; i++) kv.set(`tb:customers:n${i}`, rec(`n${i}`, { name: `Person ${i}`, notes: "日本".repeat(i % 2 ? 40 : 4000) }, i));
    const { screen, run } = worker(kv);
    const seen: string[] = [];
    let cursor: string | undefined, pages = 0;
    do {
      const s = await screen({ table: "customers", ...(cursor ? { cursor } : {}) });
      expect(new TextEncoder().encode(JSON.stringify(await run("launcher.records", { table: "customers", ...(cursor ? { cursor } : {}) }))).length).toBeLessThan(512 * 1024);
      expect(s.items.length).toBeLessThanOrEqual(LAUNCH_LIMITS.page);
      seen.push(...s.items.map((i) => i.title));
      cursor = s.next;
      pages++;
    } while (cursor && pages < 60);
    expect(new Set(seen).size).toBe(95);
    expect(seen).toHaveLength(95);
  });

  it("a record too long for a form is opened instead", async () => {
    const { screen } = worker(new Map([["tb:customers:c", rec("c", { name: "Long", notes: "a".repeat(15_000) })]]));
    const [it0] = (await screen({ table: "customers" })).items;
    expect(titles(it0)).toEqual(["Open customer", "Mark as Regular", "Mark as Away", "Mark as vip", "Copy name", "Delete customer"]);
    expect((it0?.detail?.text ?? "").length).toBeLessThanOrEqual(LAUNCH_LIMITS.detail + 1);
  });

  it("hostile record text is one plain row each, and nothing of it is left out", async () => {
    const nasty = ["\u202e<b>evil</b>\u200b\nname", "\u2800\u3164\u200d", "😀".repeat(200), "\u0085\u0007", `${"x".repeat(198)}😀`, "", "\ud83d"];
    const kv = new Map<string, unknown>(nasty.map((name, i) => [`tb:customers:h${i}`, rec(`h${i}`, { name, email: name, site: "javascript:alert(1)", notes: name, tags: [name], stage: name }, 100 - i)]));
    kv.set("tb:customers:broken", "{not json");
    kv.set("tb:customers:list", [1, 2]);
    const { screen } = worker(kv);
    const s = await screen({ table: "customers" });
    expect(s.items).toHaveLength(nasty.length);
    expect(s.items[0]?.title).toBe("<b>evil</b> name");
    expect(s.items[1]?.title).toBe("Customer without a name");
    // A made-up address is copied, never opened.
    expect(s.items.flatMap((i) => i.actions ?? []).filter((a) => a.do === "link")).toEqual([]);
    expect(await screen({ query: "evil" }).then((x) => x.items.length)).toBe(1);
  });

  it("a table that is not declared is refused, and an odd cursor starts at the beginning", async () => {
    const { run, screen } = worker(seed());
    await expect(run("launcher.records", { table: "secrets" })).rejects.toThrow("Shop keeps no list of that name.");
    expect((await screen({ table: "customers", cursor: "-1; drop" })).items).toHaveLength(2);
    expect((await screen(null)).items.length).toBeGreaterThan(0);
  });

  it("an empty table offers its first record", async () => {
    const { screen } = worker(new Map());
    expect((await screen({ table: "orders" })).items.map((i) => i.title)).toEqual(["Add an order"]);
  });
});

describe("what people do most with a record, right after opening it (core/app/quickActs.ts)", () => {
  const TASKS = { tasks: { one: "task", title: "title", fields: { title: "text!", who: "text", status: "choice: Open | Doing | Done", due: "date" } } };
  const late = () => new Map<string, unknown>([["tb:tasks:t1", rec("t1", { title: "Chairs", status: "Open", due: "2020-01-02" })]]);
  it("is one press, saves that and nothing else, and is not offered twice", async () => {
    const kv = late(), w = worker(kv, draft(page(TASKS, 'const tasks = mini.table("tasks");')));
    const { items } = await w.screen({ table: "tasks" }), got = titles(byTitle(items, "Chairs")) ?? [];
    expect(got.slice(0, 4)).toEqual(["Open task", "Mark as Doing", "Mark as done", "Move to tomorrow"]);
    expect(new Set(got).size).toBe(got.length);
    const act = byTitle(items, "Chairs")?.actions?.[1] as unknown as { action: string; input: object };
    await w.run(act.action.replace(/^com\.acme\.shop\.|\.v1$/g, ""), act.input);
    expect(kv.get("tb:tasks:t1")).toMatchObject({ title: "Chairs", status: "Doing", due: "2020-01-02" });
  });
  it("goes by the words of an app in another language, and is left out where Mini has no words of it", async () => {
    const asked = async (lang: string, options: string) => {
      const kv = late(), got = kv.get("tb:tasks:t1") as object;
      kv.set("tb:tasks:t1", { ...got, status: options.split(" | ")[0] });
      const tables = { tasks: { ...TASKS.tasks, fields: { ...TASKS.tasks.fields, status: `choice: ${options}` } } };
      const { items } = await worker(kv, draft(page(tables, 'const tasks = mini.table("tasks");').replace("<html>", `<html lang="${lang}">`))).screen({ table: "tasks" });
      return titles(byTitle(items, "Chairs")) ?? [];
    };
    expect((await asked("de", "Offen | In Arbeit | Erledigt")).slice(0, 4)).toEqual(["Open task", "Mark as In Arbeit", "Mark as Erledigt", "Move to tomorrow"]);
    expect(await asked("cy", "Open | Doing | Done")).not.toContain("Move to tomorrow");
  });
});

describe("every table at once: what Mini's search asks", () => {
  it("one section for each table with something, the rest counted, and forms to add when nothing is typed", async () => {
    const kv = seed();
    for (let i = 0; i < 12; i++) kv.set(`tb:orders:p${i}`, rec(`p${i}`, { what: `Bouquet ${i}` }, 20 + i));
    const { screen } = worker(kv);
    const all = await screen();
    expect(all.sections.map((s) => [s.title, s.items.length])).toEqual([["Customers", 2], [`Orders (${LAUNCH_LIMITS.perTable} of 13)`, LAUNCH_LIMITS.perTable], ["Add", 2]]);
    const found = await screen({ query: "lind" });
    expect(found.sections.map((s) => [s.title, s.items.map((i) => i.title)])).toEqual([["Customers", ["Bo Lind"]], ["Orders", ["Table roses"]]]);
    expect((await screen({ query: "zzz" })).items).toEqual([]);
  });
});

describe("records shared with the workspace", () => {
  const shared = () => {
    const kv = seed();
    kv.set("team/v1/in-use", { at: "collab/v1/t/w:a/o/ws/k3y9k3y9.t-" });
    kv.set("collab/v1/t/w:a/o/ws/k3y9k3y9.t-customers/e/S", { value: { name: "Shared Sam", stage: "New", createdAt: 5 }, seq: 1, at: 9 });
    return kv;
  };
  it("are read from the copy on this device, which says so, and changed only with the actions made for it", async () => {
    const { screen } = worker(shared());
    const { items } = await screen({ table: "customers" });
    expect(items.map((i) => i.title)).toEqual(["Shared Sam"]);
    expect(items[0]?.detail?.facts?.at(-1)).toEqual({ label: "Shared", value: "As it was when Shop was last open here" });
    const uses = (items[0]?.actions ?? []).flatMap((a) => ("action" in a ? [a.action] : []));
    expect(new Set(uses)).toEqual(new Set(["com.acme.shop.customers.change-shared.v1", "com.acme.shop.customers.remove-shared.v1"]));
  });
  const NOW: Room = (name) => ({ live: true, entries: name.endsWith(".t-customers") ? [{ id: "N", value: { name: "New Nora", stage: "New", createdAt: 5 }, at: 9 }] : [] });
  it("are what the workspace has now where it answers, and nothing says they are old", async () => {
    const { items } = await worker(shared(), undefined, NOW).screen({ table: "customers" });
    expect(items.map((i) => i.title)).toEqual(["New Nora"]);
    expect(JSON.stringify(items)).not.toContain("last open here");
  });
  it("are not there where the workspace says no; the copy stands in only while it cannot be asked", async () => {
    for (const code of ["forbidden", "not_found"]) {
      const { items } = await worker(shared(), undefined, () => { throw Object.assign(new Error("no"), { code }); }).screen({ table: "customers", query: "sam" });
      expect(items.map((i) => i.title).join()).not.toContain("Shared Sam");
    }
    const { items } = await worker(shared(), undefined, () => { throw Object.assign(new Error("away"), { code: "upstream_error" }); }).screen({ table: "customers" });
    expect(items.map((i) => i.title)).toEqual(["Shared Sam"]);
  });
  it("without those actions a row only opens and copies", async () => {
    const { screen } = worker(shared(), draft(page(TABLES), { teamKey: undefined }));
    const { items } = await screen({ table: "customers" });
    expect(titles(items[0])).toEqual(["Open customer", "Copy name"]);
    expect((await screen({ table: "customers", query: "new one" })).items).toEqual([]);
  });
  it("the form to add one says in plain words where to go instead", async () => {
    const { run } = worker(shared());
    await expect(run("customers.add", { name: "X" })).rejects.toThrow(/^These customers are shared with the workspace\. Open Shop to add or change them\./);
  });
});

describe("adding from the words that were typed (core/app/quickWords.ts)", () => {
  const lately = (more: object = {}) => {
    const kv = seed();
    kv.set("tb:customers:c3", { ...rec("c3", { name: "Kim Oduya", stage: "New", ...more }), createdAt: Date.now() - 86_400_000 });
    return kv;
  };
  const row = async (query: string, kv = lately(), d = draft(), table?: string) => (await worker(kv, d).screen({ query, ...(table ? { table } : {}) })).items.find((i) => i.id.startsWith("quick:"));

  it("one row says all that was understood; the press runs the table's own add action, which says so and how to undo it", async () => {
    const kv = lately(), before = kv.size, w = worker(kv);
    const it = (await w.screen({ query: "Ana Ruiz, ana@cedar.example, Regular, vip, likes tea" })).items;
    expect(it.map((i) => i.title)).toEqual(["Add to Shop: Ana Ruiz"]);
    expect(it[0]?.subtitle).toBe("Email ana@cedar.example \u00b7 Stage Regular \u00b7 Vip Yes \u00b7 Notes likes tea");
    expect(it[0]?.actions?.map((a) => [a.do, a.title])).toEqual([["run", "Add a customer"], ["form", "Add with changes"]]);
    // Looking adds nothing.
    expect(kv.size).toBe(before);
    const go = it[0]?.actions?.[0] as { action: string; input: object };
    expect(go.action).toBe("com.acme.shop.customers.add.v1");
    const done = await w.run("customers.add", go.input, "user");
    expect(done).toMatchObject({ item: { name: "Ana Ruiz", stage: "Regular", vip: true, notes: "likes tea" }, message: "Added Ana Ruiz to Shop.", undo: { action: "com.acme.shop.records.undo.v1", input: { changeId: expect.any(String) }, title: "Take Ana Ruiz out again" } });
    expect(manifest().actions.find((a) => a.id === done.undo.action)).toMatchObject({ sideEffect: "local", handler: "worker" });
    expect(await w.run("records.undo", done.undo.input, "user")).toEqual({ restored: 1, leftCount: 0, message: "Took Ana Ruiz out of Shop again." });
    expect(kv.size).toBe(before);
    await expect(w.run("records.undo", done.undo.input, "user")).rejects.toThrow("cannot be taken back any more");
  });

  it("stands aside unless the line names the app or its records, or the app is in use and the pieces fit", async () => {
    expect(await row("Ana Ruiz, Regular")).toBeTruthy();
    expect(await row("Ana Ruiz, Regular", seed())).toBeUndefined();
    expect(await row("Ana Ruiz, Regular", new Map())).toBeUndefined();
    for (const q of ["Ana Ruiz", "roses", "dinner with Sam, bring wine", "customers in Berlin", "shop"]) expect(await row(q), q).toBeUndefined();
    for (const q of ["customer Ana Ruiz", "add to shop Ana Ruiz", "add Ana Ruiz to customers", "shop: Ana Ruiz"]) expect((await row(q, new Map()))?.title, q).toBe("Add to Shop: Ana Ruiz");
    // One row for an app, in the table the line is for, after what was found.
    const { items } = await worker(lately()).screen({ query: "order White lilies, for Bo Lind, $340" });
    expect(items.map((i) => i.id)).toEqual(["quick:orders"]);
    expect(items[0]?.subtitle).toBe("Customer Bo Lind \u00b7 Price 340");
    const found = (await worker(lately()).screen({ query: "customer kim" })).items;
    expect(found.map((i) => i.title)).toEqual(["Kim Oduya", "Add to Shop: kim"]);
  });

  it("not sure enough, it is a button where nothing else was found, never a row", async () => {
    const got = await worker(seed()).screen({ query: "Ana Ruiz, Regular" });
    expect(got.items).toEqual([]);
    expect(got.empty).toMatchObject({ title: "Nothing matches", text: "Add to Shop: Ana Ruiz \u00b7 Stage Regular", action: { do: "run", action: "com.acme.shop.customers.add.v1", input: { name: "Ana Ruiz", stage: "Regular" } } });
    expect((await worker(seed()).screen({ query: "Ana Ruiz" })).empty?.action).toBeUndefined();
  });

  it("in the list of one table the line is read too, and a plain name still gives the form", async () => {
    expect((await row("Ana Ruiz, Regular", new Map(), draft(), "customers"))?.actions?.[0]).toMatchObject({ do: "run", input: { name: "Ana Ruiz", stage: "Regular" } });
    const { items } = await worker(new Map()).screen({ query: "Ana Ruiz", table: "customers" });
    expect(items.map((i) => [i.id, i.actions?.[0]?.do])).toEqual([["add:customers", "form"]]);
  });

  it("something that must be given is missing: the form opens with the rest, and nothing is added", async () => {
    const need = page({ visits: { one: "visit", title: "what", fields: { what: "text!", customer: "link!: customers", at: "date" } }, customers: { one: "customer", title: "name", fields: { name: "text!" } } }, 'mini.table("visits");');
    const it = await row("visit Measure windows, 2027-01-08", new Map(), draft(need));
    expect(it?.subtitle).toBe("At Fri 8 January 2027 \u00b7 Still needs: customer");
    expect(it?.actions).toEqual([{ do: "form", title: "Add a visit", icon: "edit", action: "com.acme.shop.visits.add.v1", input: { what: "Measure windows", at: "2027-01-08" } }]);
  });

  it("a record that goes by a choice is called what it is", async () => {
    const need = page({ checks: { one: "check", title: "result", fields: { on: "date!", result: "choice: Fine | Not safe" } } }, 'mini.table("checks");');
    const w = worker(new Map(), draft(need)), it = (await w.screen({ query: "check Friday, not safe" })).items[0];
    expect(it?.title).toBe("Add a check to Shop");
    expect(it?.subtitle).toMatch(/^On Fri .+ \u00b7 Result Not safe$/);
    expect((await w.run("checks.add", (it?.actions?.[0] as { input: object } | undefined)?.input, "user")).message).toBe("Added the check to Shop.");
  });

  it("the same name again is said, and what no two may share opens the one there is", async () => {
    expect((await row("customer Bo Lind, New"))?.subtitle).toBe("Stage New \u00b7 There is already a customer with this name");
    const one = page({ parts: { one: "part", title: "name", fields: { name: "text!", sku: "text unique" } } }, 'mini.table("parts");');
    const it = await row("part Bolt, sku a-1", new Map([["tb:parts:p1", rec("p1", { name: "Screw", sku: "A-1" })]]), draft(one));
    expect(it).toMatchObject({ title: "Already in Shop: Screw", subtitle: "No two parts can have the same sku", actions: [{ do: "open", params: { table: "parts", record: "p1" } }] });
  });

  it("shared records ask first, through the action that asks, or are not offered", async () => {
    const team = (d = draft()) => {
      const kv = lately();
      kv.set("team/v1/in-use", { at: "team/x/" });
      kv.set("team/x/customers/e/s1", { value: { name: "Sam", stage: "New", createdAt: Date.now() }, at: 5 });
      return row("customer Ana Ruiz, Regular", kv, d);
    };
    expect((await team())?.actions?.[0]).toMatchObject({ action: "com.acme.shop.customers.change-shared.v1" });
    expect(manifest().actions.find((a) => a.id === "com.acme.shop.customers.change-shared.v1")).toMatchObject({ sideEffect: "external" });
    expect(await team(draft(page(TABLES), { teamKey: undefined }))).toBeUndefined();
  });

  it("text meant for something else is only ever text, in a row Mini draws", async () => {
    const it = await row(`customer <b>Ana</b>\u202e\u200b, notes ${"\u202e"}<script>x</script>`);
    expect(it?.title).toBe("Add to Shop: <b>Ana</b>");
    expect(await row(`customer ${"x".repeat(480)}, Regular`)).toBeTruthy();
    expect(await row("customer \u200b\u2060")).toBeUndefined();
  });
});
