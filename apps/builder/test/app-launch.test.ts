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
type Manifest = { launcher?: { commands: Array<Record<string, any>>; search?: string }; actions: Array<Record<string, any>> };
const manifest = (d = draft()) => draftToManifest(d) as unknown as Manifest;

/** The worker as the host reads it, over one pretend storage. */
function worker(kv: Map<string, unknown>, d = draft()) {
  const text = unzipStored(installPackage(d))["worker.js"] ?? "";
  const table = new Function(`return ${text.replace(/^\/\/.*\nexport default /, "").replace(/;\s*$/, "")}`)() as Record<string, (i: unknown, c: unknown) => Promise<any>>;
  const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const cap = async (_c: string, op: string, args: Record<string, any> = {}) => {
    const keys = [...kv.keys()].filter((k) => k.startsWith(String(args.prefix ?? ""))).sort();
    if (op === "getPrefix") return { entries: keys.slice(0, args.limit).map((key) => ({ key, value: copy(kv.get(key)) })) };
    if (op === "list") return { keys };
    if (op === "get") return { value: copy(kv.get(args.key)) };
    if (op === "getMany") return { values: Object.fromEntries(args.keys.filter((k: string) => kv.has(k)).map((k: string) => [k, copy(kv.get(k))])) };
    if (op === "set") kv.set(args.key, copy(args.value));
    if (op === "delete") kv.delete(args.key);
    return { ok: true };
  };
  const run = (id: string, input: unknown = {}) => {
    const fn = table[`com.acme.shop.${id}.v1`];
    if (!fn) throw new Error(`no action ${id}`);
    return fn(input, { cap });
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
    expect(m.actions.find((a) => a.id === launcherSearchOf(m))).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(surfaceNotes({ html: page(TABLES) }).join(" ")).toContain("Mini's search finds its records by any word in them");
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
    const input = (title: string) => (bo?.actions?.find((a) => a.title === title) as { input: object }).input;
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
