// @vitest-environment happy-dom
// Finished work out of the way (core/app/archived.ts, docs/design/builder-app-archive.md): in the page Builder ships, alone and with
// a team, in Mini's Records window, in a search, and for the Agent and the launcher through the package's worker.
import { ARCHIVED, isArchived } from "@mini/types/archivedRecords";
import { repeatRules } from "@mini/types/recordRepeat";
import { describe, expect, it, vi } from "vitest";
import { ARCHIVE_AFTER_DAYS, archivedMark } from "../src/core/app/archived";
import { withApp } from "../src/core/app/history";
import { type AppRecord, RECORD_LIMITS, recordTools } from "../src/core/app/records";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import type { AppDraft, Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";
import { office } from "./office";

const TABLES = '<script type="application/json" data-mini-tables>{"deals":{"one":"deal","many":"deals","title":"name","fields":{"name":"text!","stage":"choice: New | Talking | Won","value":"number","who":"link: people"}},"people":{"one":"person","many":"people","title":"name","fields":{"name":"text! unique"}}}</script>';
const page = `<!doctype html><html><head><title>Deals</title></head><body><main class="page"><div id="find"></div><ul id="list"></ul><input id="name"><button id="add">Add</button></main>${TABLES}<script>
const deals = mini.table("deals"), people = mini.table("people"), list = document.getElementById("list");
const look = finder(document.getElementById("find"), "deals", { total: "value", onChange: () => draw() });
window.api = { deals, people, mini };
const draw = () => { list.textContent = look.apply(deals.all()).map((d) => d.name).join(","); };
deals.onChange(draw); draw();
document.getElementById("add").addEventListener("click", () => { deals.add({ name: document.getElementById("name").value }); });
document.body.setAttribute("data-started", "");
</script></body></html>`;
const app: AppDraft = { html: page, header: { name: "Deals", description: "Deals.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} };
const draft: Draft = { ...withApp(draftOf("focus"), app), id: "com.acme.deals", name: "Deals" };
const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
type Person = ReturnType<ReturnType<typeof office>["person"]>;
interface Table { all(): AppRecord[]; get(id: string): AppRecord | null; add(v: object): AppRecord; update(id: string, v: object): AppRecord; remove(id: string): AppRecord | null; restore(r: object): AppRecord; archive(id: string): AppRecord; unarchive(id: string): AppRecord; archived(): AppRecord[]; archivedAt(id: string): { at: number; by: string } | null }
const api = (p: Person) => (p.win as unknown as { api: { deals: Table; people: Table } }).api;
const DAY = 86_400_000;
const deal = (id: string, name: string, more = {}, n = 1): [string, unknown] => [`tb:deals:${id}`, { id, name, stage: "New", value: null, who: null, ...more, createdAt: n, updatedAt: n }];
const alone = async (kv: [string, unknown][] = [deal("a", "Acme", {}, 1), deal("b", "Birch", { stage: "Won", who: "p" }, 2), deal("c", "Cedar", { stage: "Won" }, 3), ["tb:people:p", { id: "p", name: "Bo", createdAt: 1, updatedAt: 1 }]]) => {
  const p = office(draft).person("Me", "member", { team: false, kv });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  return p;
};
const names = (t: AppRecord[]) => t.map((r) => r.name).join();

/** An action of the package's worker, over what a person's Mini keeps. */
const worker = (kv: Map<string, unknown>) => {
  const text = unzipStored(installPackage(draft))["worker.js"] ?? "";
  const table = new Function(`return ${text.replace(/^\/\/.*\nexport default /, "").replace(/;\s*$/, "")}`)() as Record<string, (i: unknown, c: unknown) => Promise<{ items: Record<string, unknown>[]; total: number; note?: string }>>;
  const cap = async (c: string, op: string, a: { prefix?: string; key?: string; keys?: string[]; value?: unknown }) => {
    if (c === "collab.room") return { live: false };
    if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(a.prefix ?? "")).map(([key, value]) => ({ key, value: structuredClone(value) })) };
    if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(a.prefix ?? "")) };
    if (op === "get") return { value: structuredClone(kv.get(a.key ?? "")) };
    if (op === "getMany") return { values: Object.fromEntries((a.keys ?? []).filter((k) => kv.has(k)).map((k) => [k, structuredClone(kv.get(k))])) };
    if (op === "set") kv.set(a.key ?? "", structuredClone(a.value));
    return { ok: true };
  };
  return (name: string, input: unknown = {}) => {
    const run = table[`com.acme.deals.${name}.v1`];
    if (!run) throw new Error(`no action ${name}, only ${Object.keys(table)}`);
    return run(input, { cap });
  };
};

describe("the mark", () => {
  it("is the same for the page's own code, which cannot import it, as for everyone else", () => {
    const tools = recordTools(RECORD_LIMITS), r = { id: "a", name: "Acme", createdAt: 1, updatedAt: 1 } as unknown as AppRecord;
    const put = tools.shelve(r, "Asha");
    expect(isArchived(put)).toBe(true);
    expect(archivedMark(put)).toEqual(tools.old(put));
    expect(tools.old(put)).toMatchObject({ by: "Asha", at: put.updatedAt });
    const back = tools.shelve(put, null);
    expect(back).toEqual({ ...r, updatedAt: back.updatedAt });
    expect([isArchived(back), archivedMark(back), tools.old(back)]).toEqual([false, null, null]);
    for (const odd of [null, "yes", true, {}, { at: "today" }]) expect([isArchived({ [ARCHIVED]: odd }), tools.old({ ...r, [ARCHIVED]: odd } as AppRecord)]).toEqual([false, null]);
  });
  it("stays behind when the next one of work that comes back is made", () => {
    const next = repeatRules().after({ field: "again", date: "due", status: "stage", done: "Done", open: "New", clear: {} } as never, ["name", "due", "stage", "again"], { id: "a", name: "Pay", due: "2026-01-05", stage: "Done", again: "Every week", [ARCHIVED]: { at: 1, by: "" } } as never, new Date("2026-01-05T10:00:00Z"));
    expect(next).toMatchObject({ name: "Pay", stage: "New" });
    expect(isArchived(next)).toBe(false);
  });
});

describe("in the app", () => {
  it("leaves the app's lists, is still found by a link, and comes back as it was", async () => {
    const p = await alone(), { deals, people } = api(p), before = deals.get("b");
    const heard = vi.fn();
    (deals as unknown as { onChange(fn: (r: AppRecord[]) => void): void }).onChange((all) => heard(names(all)));
    expect(deals.archive("b")).toMatchObject({ name: "Birch", stage: "Won", who: "p" });
    await wait(() => expect(heard).toHaveBeenLastCalledWith("Acme,Cedar"));
    expect(p.list()).toBe("Cedar,Acme");
    expect([names(deals.all()), names(deals.archived()), deals.get("b")?.name]).toEqual(["Acme,Cedar", "Birch", "Birch"]);
    expect(deals.archivedAt("b")?.at).toBeGreaterThan(Date.now() - 5000);
    expect([deals.archivedAt("a"), deals.archivedAt("nobody")]).toEqual([null, null]);
    // What the app gets has no trace of the mark, and a change of it does not bring it back.
    expect(Object.keys(deals.get("b") ?? {}).filter((k) => k.startsWith("~"))).toEqual([]);
    deals.update("b", { value: 5 });
    expect(names(deals.all())).toBe("Acme,Cedar");
    await wait(() => expect(p.kv.get("tb:deals:b")).toMatchObject({ value: 5, [ARCHIVED]: { by: "" } }));
    // Twice is once, and the first time stays.
    const at = deals.archivedAt("b")?.at;
    deals.archive("b");
    expect(deals.archivedAt("b")?.at).toBe(at);
    deals.unarchive("b");
    await wait(() => expect(p.list()).toBe("Cedar,Birch,Acme"));
    expect(deals.get("b")).toMatchObject({ ...before, value: 5, updatedAt: expect.any(Number) });
    expect(() => deals.archive("nobody")).toThrow("not there any more");
    // One that goes and comes back with Undo is as it was, archived.
    deals.archive("b");
    const gone = deals.remove("b") as AppRecord;
    deals.restore(gone);
    expect([names(deals.all()), names(deals.archived())]).toEqual(["Acme,Cedar", "Birch"]);
    // A name only one may have is still taken, and the message says where it is.
    people.archive("p");
    expect(() => people.add({ name: "Bo" })).toThrow('There is already a person with the name "Bo", which is archived.');
  });

  it("stands beside the total of a list, as much of it as fits the search", async () => {
    const p = await alone([deal("a", "Acme", { value: 1200 }, 1), deal("b", "Birch", { value: 300.5, stage: "Won" }, 2), deal("c", "Cedar", {}, 3), deal("d", "Dune", { value: 40 }, 4)]), { deals } = api(p);
    const box = p.el("#find input") as unknown as HTMLInputElement, sum = () => p.el("#find .mk-sum").textContent;
    const search = (words: string) => { box.value = words; box.dispatchEvent(new p.win.Event("input", { bubbles: true }) as never); };
    await wait(() => expect(sum()).toBe("Total value: 1,540.5 (1 empty)"));
    deals.archive("b");
    await wait(() => expect(sum()).toBe("Total value: 1,240 (1 empty) · Archived: 300.5"));
    deals.archive("d");
    await wait(() => expect(sum()).toBe("Total value: 1,200 (1 empty) · Archived: 340.5"));
    search("birch");
    // Nothing that is shown has one: there is no total to stand beside.
    await wait(() => expect(sum()).toBe(""));
    search("new");
    await wait(() => expect(sum()).toBe("Total value: 1,200 (1 empty) · Archived: 40"));
    // One without a number says nothing.
    deals.unarchive("b"); deals.unarchive("d"); deals.archive("c");
    search("");
    await wait(() => expect(sum()).toBe("Total value: 1,540.5"));
  });

  it("is said beside a search, and opens from there", async () => {
    const p = await alone(), { deals } = api(p);
    const box = p.el("#find input") as unknown as HTMLInputElement;
    const old = () => [...p.win.document.querySelectorAll("#find button")].find((b) => /^Archived: /.test(b.textContent)) as unknown as HTMLButtonElement | undefined;
    const search = (words: string) => { box.value = words; box.dispatchEvent(new p.win.Event("input", { bubbles: true }) as never); };
    deals.archive("b"); deals.archive("c");
    expect(old()?.hidden ?? true).toBe(true);
    search("birch");
    await wait(() => expect(old()?.textContent).toBe("Archived: 1"));
    expect([old()?.hidden, p.list()]).toEqual([false, ""]);
    search("e");
    await wait(() => expect(old()?.textContent).toBe("Archived: 1"));
    search("r");
    await wait(() => expect(old()?.textContent).toBe("Archived: 2"));
    old()?.click();
    const list = p.el("dialog.mk-old");
    expect([...list.querySelectorAll("li")].map((l) => l.textContent).sort()).toEqual(["Birch", "Cedar"]);
    search("");
    await wait(() => expect(old()?.hidden ?? true).toBe(true));
  });
});

describe("for the Agent and the launcher", () => {
  const kv = () => new Map<string, unknown>([deal("a", "Acme", {}, 1), deal("b", "Birch", { stage: "Won", [ARCHIVED]: { at: 5, by: "Asha" } }, 2)]);
  it("a list leaves it out and says so, words find it, and Mini's own search gets all of them", async () => {
    const run = worker(kv());
    const all = await run("deals.list");
    expect(all.items.map((r) => r.name)).toEqual(["Acme"]);
    expect([all.total, all.note]).toEqual([1, "1 archived deal is not in this list. Use find to search it too."]);
    const found = await run("deals.list", { find: "birch" });
    expect(found.items).toMatchObject([{ name: "Birch", archived: true }]);
    expect(found.note).toBeUndefined();
    const every = await run("deals.list", { [ARCHIVED]: true });
    expect([every.items.map((r) => r.name).sort(), every.note]).toEqual([["Acme", "Birch"], undefined]);
    expect((await run("deals.list", { find: "acme" })).items[0]).not.toHaveProperty("archived");
  });
});

// ---- the Records window ---------------------------------------------------------------------------------

function hand(p: Person) {
  const inside = (s: string) => p.el(s)?.shadowRoot as unknown as ShadowRoot;
  const dialog = () => inside("[data-mini-records-window]").querySelector("dialog") as HTMLDialogElement;
  const text = () => dialog().textContent ?? "";
  return {
    text,
    says: (words: string) => wait(() => expect(text()).toContain(words)),
    title: (t: string) => wait(() => expect(dialog().querySelector("h2")?.textContent).toBe(t)),
    has: (label: string) => [...dialog().querySelectorAll("button")].some((x) => x.textContent?.startsWith(label)),
    press: async (label: string) => {
      const b = await vi.waitFor(() => { const found = [...dialog().querySelectorAll("button")].find((x) => x.textContent?.startsWith(label) && !x.disabled); if (!found) throw new Error(`no "${label}" in "${text()}"`); return found; }, { timeout: 4000 });
      b.click();
    },
    names: () => [...dialog().querySelectorAll<HTMLElement>(".rows .line .f")].map((r) => r.textContent).join(),
    tick: (name: string) => [...dialog().querySelectorAll<HTMLElement>(".rows .line")].find((r) => r.querySelector(".f")?.textContent === name)?.querySelector("span")?.dispatchEvent(new p.win.Event("click", { bubbles: true, cancelable: true }) as never),
    records: async () => { await wait(() => expect(inside("[data-mini-records]")).toBeTruthy()); (inside("[data-mini-records]").querySelector("button") as HTMLButtonElement).click(); },
  };
}

describe("in Mini's Records window", () => {
  it("archives the ticked ones as one step with Undo, shows them apart, and brings back in one press", async () => {
    const p = await alone(), h = hand(p);
    await h.records();
    await h.press("Open the table");
    await wait(() => expect(h.names()).toBe("Acme,Birch,Cedar"));
    h.tick("Birch"); h.tick("Cedar");
    await h.press("Archive");
    await h.says("2 deals were archived.");
    await wait(() => expect([h.names(), p.list()]).toEqual(["Acme", "Acme"]));
    await h.press("Undo");
    await wait(() => expect([h.names(), p.list()]).toEqual(["Acme,Birch,Cedar", "Cedar,Birch,Acme"]));
    h.tick("Birch");
    await h.press("Archive");
    await h.press("Archived (1)");
    await h.title("Archived deals");
    await wait(() => expect(h.names()).toBe("Birch"));
    h.tick("Birch");
    await h.press("Bring back");
    await h.says("1 deal was brought back.");
    await wait(() => expect(p.list()).toBe("Cedar,Birch,Acme"));
    expect(Object.keys(p.kv.get("tb:deals:b") as object)).not.toContain(ARCHIVED);
  });

  it("offers finished work that nobody touched for a while, and never what is open or was changed lately", async () => {
    const long = Date.now() - (ARCHIVE_AFTER_DAYS + 2) * DAY;
    const p = await alone([deal("a", "Old and open", {}, long), deal("b", "Old and won", { stage: "Won" }, long + 1), deal("c", "Won lately", { stage: "Won" }, Date.now() - 5 * DAY)]), h = hand(p);
    await h.records();
    await h.press("Archive 1 finished deal");
    await h.says("1 deal was archived.");
    await wait(() => expect(p.list()).toBe("Won lately,Old and open"));
    await h.press("Undo");
    await wait(() => expect(p.list()).toBe("Won lately,Old and won,Old and open"));
    // Taken back is not touched: it can still be archived.
    await wait(() => expect(h.has("Archive 1 finished deal")).toBe(true));
  });
});

describe("while a workspace shares the records", () => {
  it("is out of the way for everyone, says who did it, and one who may only look has no way to", async () => {
    const all = office(draft), asha = all.person("Asha"), ben = all.person("Ben"), vic = all.person("Vic", "viewer");
    const says = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
    await says(asha, "Only you"); asha.press("Share"); await says(asha, "Share this app"); asha.press("Share with Sales"); await says(asha, "Shared with Sales");
    for (const p of [ben, vic]) { await says(p, "Asha shares"); p.press("Open the shared records"); await says(p, "Shared with"); }
    asha.add("Acme"); asha.add("Birch");
    await wait(() => expect([ben.list(), vic.list()]).toEqual(["Birch,Acme", "Birch,Acme"]));
    const id = api(ben).deals.all().find((r) => r.name === "Birch")?.id ?? "";
    api(ben).deals.archive(id);
    await wait(() => expect([asha.list(), vic.list()]).toEqual(["Acme", "Acme"]));
    expect(api(asha).deals.archivedAt(id)).toMatchObject({ by: "Ben" });
    // What the Portal refuses goes back to how it is for everyone.
    try { api(vic).deals.unarchive(id); } catch { /* said at once */ }
    await wait(() => expect([asha.list(), ben.list(), vic.list()]).toEqual(["Acme", "Acme", "Acme"]));
    api(asha).deals.unarchive(id);
    await wait(() => expect([ben.list(), vic.list()]).toEqual(["Birch,Acme", "Birch,Acme"]));
  });
});
