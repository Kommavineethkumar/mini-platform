// @vitest-environment happy-dom
// Two people who do things to the same records at the same moment, in the page Builder ships: what one saves is on its way while the
// other's change gets there first. Nobody's change goes without a word, and an Undo takes back only what it was pressed for.
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import type { AppDraft, Draft } from "../src/core/types";
import { office } from "./office";

type Rec = Record<string, unknown> & { id: string; name: string };
interface Table { all(): Rec[]; get(id: string): Rec | null; add(v: object): Rec; update(id: string, v: object, opened?: object): Rec; remove(id: string): Rec | null; restore(r: object, saved?: object): Rec | null }
const TABLES = {
  firms: { one: "firm", title: "name", fields: { name: "text!" } },
  deals: { one: "deal", title: "name", fields: { name: "text!", stage: "choice: New | Won | Lost", value: "number", note: "long", firm: "link: firms" } },
};
const html = `<!doctype html><html><head><title>Deals</title></head><body><main class="page"><ul id="list"></ul><input id="name"></main>
<script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><script>
const deals = mini.table("deals"), firms = mini.table("firms"), list = document.getElementById("list");
window.api = { deals, firms };
const draw = () => { list.textContent = deals.all().map((d) => d.name + ":" + d.stage).join(","); };
deals.onChange(draw); draw();
document.body.setAttribute("data-started", "");
</script></body></html>`;
const draft: Draft = withApp(draftOf("focus"), { html, header: { name: "Deals", description: "Deals.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} } as AppDraft);
const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
const pause = (ms = 60) => new Promise((r) => setTimeout(r, ms));

type Person = ReturnType<ReturnType<typeof office>["person"]>;
const api = (p: Person) => (p.win as unknown as { api: { deals: Table; firms: Table } }).api;
const deal = (id: string, more: object = {}): [string, unknown] => [`tb:deals:${id}`, { id, createdAt: Number.parseInt(id, 36), updatedAt: 1, name: id, stage: "New", value: null, note: "", firm: null, ...more }];
const FIELDS = ["name", "stage", "value", "note", "firm"];
const bare = (list: Rec[]) => list.map((r) => Object.fromEntries(["id", ...FIELDS].map((k) => [k, r[k] ?? null])));
const says = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));

/** Mini's Records window in the app, as a person uses it. */
function hand(p: Person) {
  const shadow = (s: string) => p.el(s)?.shadowRoot as unknown as ShadowRoot;
  const inside = () => shadow("[data-mini-records-window]"), dialog = () => inside().querySelector("dialog") as HTMLDialogElement;
  const way = () => shadow("[data-mini-records]")?.querySelector("button") as HTMLButtonElement;
  const find = (label: string) => [...dialog().querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(label) && !b.disabled);
  const send = (el: Element | null | undefined, type: string) => void el?.dispatchEvent(new p.win.Event(type, { bubbles: true, cancelable: true }) as never);
  const self = {
    text: () => dialog().textContent ?? "",
    title: (t: string) => wait(() => expect(inside().querySelector("h2")?.textContent).toBe(t)),
    says: (words: string) => wait(() => expect(dialog().textContent).toContain(words)),
    open: async () => { await wait(() => { expect(way()).toBeTruthy(); expect(way().hidden).toBe(false); }); p.el("#name").focus(); way().click(); },
    press: async (label: string) => { await wait(() => { if (!find(label)) throw new Error(`no "${label}" in "${dialog().textContent}"`); }); find(label)?.click(); },
    pick: async (words: string) => {
      const box = () => [...dialog().querySelectorAll("label")].find((l) => l.textContent?.startsWith(words))?.querySelector("input") as HTMLInputElement;
      await wait(() => expect(box()).toBeTruthy());
      box().checked = true; send(box(), "change");
    },
    choose: (name: string, option: string) => {
      const s = [...dialog().querySelectorAll("select")].find((x) => x.getAttribute("aria-label") === name) as HTMLSelectElement;
      s.selectedIndex = [...s.options].findIndex((o) => o.textContent === option);
      send(s, "change");
    },
    /** Up to what the check says. */
    bring: async (csv: string) => {
      await self.open(); if (p.el("#list").textContent) await self.press("Bring in from");
      const bytes = new TextEncoder().encode(csv), e = new p.win.Event("drop", { bubbles: true, cancelable: true }) as unknown as { dataTransfer: unknown };
      e.dataTransfer = { files: [{ name: "deals.csv", size: bytes.length, arrayBuffer: async () => bytes.buffer, text: async () => csv }] };
      await wait(() => expect(dialog().querySelector(".drop")).toBeTruthy());
      dialog().querySelector(".drop")?.dispatchEvent(e as never);
      await self.title("Match the columns"); await self.press("Next"); await self.title("Check before you bring them in");
    },
    /** The table of all deals, with every one ticked. */
    table: async () => { await self.open(); await self.press("Open the table"); const sheet = await vi.waitFor(() => { const s = dialog().querySelector(".sheet"); if (!s) throw new Error(dialog().textContent ?? ""); return s; }); sheet.dispatchEvent(new p.win.KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true }) as never); },
  };
  return self;
}

/** What someone sends from here stays on its way: `sent` settles when some of it is, `go` lets it through. */
const held = (p: Person) => {
  let go: () => void = () => undefined;
  p.held = 0; p.hold = new Promise<void>((r) => { go = r; });
  return { sent: () => wait(() => expect(p.held).toBeGreaterThan(0)), go: async () => { await pause(); p.hold = null; go(); } };
};
const team = async (kv: [string, unknown][] = []) => {
  const o = office(draft, { merges: true }), sam = o.person("Sam", "member", { kv }), kim = o.person("Kim");
  await says(sam, "Only you"); sam.press("Share"); await says(sam, "Share this app"); sam.press(kv.length ? `Share with my ${kv.length} record${kv.length > 1 ? "s" : ""}` : "Share with Sales"); await says(sam, "Shared with Sales");
  await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with Sales");
  await wait(() => expect(bare(api(kim).deals.all())).toEqual(bare(api(sam).deals.all())));
  const there = () => Object.entries([...o.rooms].find(([n]) => n.endsWith(".t-deals"))?.[1].entries ?? {}).filter(([, e]) => !e.tomb).map(([id, e]) => ({ ...(e.value as object), id }) as Rec);
  /** Both pages show what the Portal has. */
  const agree = async () => {
    const by = (a: { id?: unknown }, b: { id?: unknown }) => (String(a.id) < String(b.id) ? -1 : 1);
    await wait(() => { for (const p of [sam, kim]) expect(bare(api(p).deals.all()).sort(by)).toEqual(bare(there()).sort(by)); });
  };
  return { o, sam, kim, agree, there };
};
/** What a person was told, wherever it was said. */
const told = (p: Person) => `${p.el("[data-mini-saves]")?.shadowRoot?.textContent ?? ""} ${p.bar()} ${p.toShell.filter((m) => m.type === "toast").map((m) => `${String(m.text)} ${String(m.copy ?? "")}`).join(" ")}`;

describe("one record, two people", () => {
  it("both change it: different fields stay, and of one field the first stays while the other person hears it", async () => {
    const { sam, kim, agree } = await team([deal("a")]), { sent, go } = held(sam);
    api(sam).deals.update("a", { note: "Sam's note", value: 5 });
    await sent(); api(kim).deals.update("a", { stage: "Won" });
    await go(); await agree();
    expect(api(kim).deals.get("a")).toMatchObject({ note: "Sam's note", value: 5, stage: "Won" });
    const again = held(sam);
    api(sam).deals.update("a", { note: "What Sam typed" });
    await again.sent(); api(kim).deals.update("a", { note: "What Kim typed" });
    await again.go(); await agree();
    expect(api(sam).deals.get("a")?.note).toBe("What Kim typed");
    await wait(() => expect(told(sam)).toContain("What Sam typed"));
  });
  it("one changes what the other removes: whoever is second hears it", async () => {
    const { sam, kim, agree } = await team([deal("a"), deal("b")]), { sent, go } = held(sam);
    api(sam).deals.update("a", { note: "What Sam typed" });
    await sent(); api(kim).deals.remove("a");
    await go(); await agree();
    expect(api(sam).deals.all().map((d) => d.id)).toEqual(["b"]);
    await wait(() => expect(told(sam)).toContain("What Sam typed"));
    const again = held(sam);
    api(sam).deals.remove("b");
    await again.sent(); api(kim).deals.update("b", { note: "Kim's note" });
    await again.go(); await agree();
    expect(api(sam).deals.get("b")?.note).toBe("Kim's note");
    await wait(() => expect(told(sam)).toContain("Kim changed this first"));
  });
  it("both remove it: it is gone, and nobody hears of a trouble", async () => {
    const { sam, kim, agree } = await team([deal("a")]), { sent, go } = held(sam);
    api(sam).deals.remove("a"); await sent(); api(kim).deals.remove("a");
    await go(); await agree(); await pause();
    expect(api(sam).deals.all()).toEqual([]);
    expect(told(sam)).not.toMatch(/first|not saved/);
  });
  it("Undo of a removal, while the other has put it back and gone on with it: theirs stays, and nothing is said to be lost", async () => {
    const { sam, kim, agree } = await team([deal("a")]), gone = api(sam).deals.remove("a") as Rec;
    await agree();
    const { sent, go } = held(sam);
    api(sam).deals.restore(gone);
    await sent(); api(kim).deals.restore({ ...gone, note: "" }); api(kim).deals.update("a", { note: "Kim's note" });
    await go(); await agree(); await pause();
    expect(api(sam).deals.get("a")?.note).toBe("Kim's note");
    expect(told(sam)).not.toMatch(/first|not saved/);
  });
  it("Undo of a change, while the other changes the same field: theirs stays, and Sam hears it", async () => {
    const { sam, kim, agree } = await team([deal("a")]), was = api(sam).deals.get("a") as Rec, now = api(sam).deals.update("a", { stage: "Won", value: 3 });
    await agree();
    const { sent, go } = held(sam);
    api(sam).deals.restore(was, now);
    await sent(); api(kim).deals.update("a", { stage: "Lost", note: "Kim's note" });
    await go(); await agree();
    expect(api(sam).deals.get("a")).toMatchObject({ stage: "Lost", note: "Kim's note" });
    await wait(() => expect(told(sam)).toContain("Kim changed this first"));
  });
});

describe("many records at once", () => {
  const CSV = "Name,Stage,Value\r\nOne,New,1\r\nTwo,New,2\r\nThree,New,3\r\n";
  const imported = async () => {
    const t = await team([deal("a")]), h = hand(t.sam);
    await h.bring(CSV); await h.press("Bring in 3"); await h.title("Done"); await t.agree();
    return { ...t, h, id: (name: string) => api(t.kim).deals.all().find((d) => d.name === name)?.id ?? "" };
  };
  it("Undo of an import, while the other works on one of them: that one stays with the work, the rest goes", async () => {
    const { sam, kim, agree, h, id } = await imported(), { sent, go } = held(sam);
    await h.press("Undo");
    await sent(); api(kim).deals.update(id("Two"), { note: "Kim's note" });
    await go(); await h.title("Records"); await agree();
    expect(api(kim).deals.all().map((d) => `${d.name} ${d.note}`)).toEqual(["a ", "Two Kim's note"]);
    await h.says("1 record was changed since, so it stays.");
  });
  it("so does taking it back later", async () => {
    const { sam, kim, agree, h, id } = await imported();
    await h.press("Done"); await h.open(); await h.press("Take back"); await h.title("Take this back?");
    const { sent, go } = held(sam);
    await h.press("Take it back");
    await sent(); api(kim).deals.update(id("Two"), { note: "Kim's note" });
    await go(); await h.title("Records"); await agree();
    expect(api(kim).deals.all().map((d) => `${d.name} ${d.note}`)).toEqual(["a ", "Two Kim's note"]);
    await h.says("1 record was changed at the same moment by someone else and stays as they have it.");
  });
  it("a change of all of them, while the other changes the same field of one: theirs stays, the rest is changed, and Undo leaves theirs", async () => {
    const { sam, kim, agree } = await team([deal("a"), deal("b"), deal("c")]), h = hand(sam);
    await h.table(); await h.press("Change a field"); h.choose("Stage", "Won");
    const { sent, go } = held(sam);
    await h.press("Change 3 deals");
    await sent(); api(kim).deals.update("b", { stage: "Lost" }); api(kim).deals.update("c", { note: "Kim's note" });
    await go();
    await h.says("1 record was changed at the same moment by someone else and stays as they have it."); await agree();
    expect(kim.list()).toBe("a:Won,b:Lost,c:Won");
    expect(api(sam).deals.get("c")?.note).toBe("Kim's note");
    // Kim goes on, and Undo takes back what this act wrote and nothing else.
    api(kim).deals.update("c", { value: 9 }); await agree();
    await h.press("Undo"); await wait(() => expect(kim.list()).toBe("a:New,b:Lost,c:New")); await agree();
    expect(api(sam).deals.get("c")).toMatchObject({ note: "Kim's note", value: 9 });
  });
  it("deletes all of them, while the other works on one: that one stays; Undo brings the rest back and leaves what the other put back", async () => {
    const { sam, kim, agree } = await team([deal("a"), deal("b"), deal("c")]), h = hand(sam), were = Object.fromEntries(api(kim).deals.all().map((d) => [d.id, d]));
    await h.table(); await h.press("Delete");
    const { sent, go } = held(sam);
    await h.press("Delete 3 deals");
    await sent(); api(kim).deals.update("b", { note: "Kim's note" });
    await go();
    await h.says("stays as they have it"); await agree();
    expect(api(kim).deals.all().map((d) => d.id)).toEqual(["b"]);
    const again = held(sam);
    await h.press("Undo");
    await again.sent(); api(kim).deals.restore(were.a as Rec); api(kim).deals.update("a", { note: "Kim put it back" });
    await again.go(); await wait(() => expect(api(kim).deals.all().map((d) => d.id)).toEqual(["a", "b", "c"])); await agree();
    expect(api(sam).deals.get("a")?.note).toBe("Kim put it back");
    expect(api(sam).deals.get("b")?.note).toBe("Kim's note");
  });
  it("an import that updates one the other changes: theirs stays, and it says so", async () => {
    const { sam, kim, agree } = await team([deal("a"), deal("b")]), h = hand(sam);
    await h.bring("Name,Value,Stage\r\na,5,Won\r\nb,6,Won\r\nNew one,7,New\r\n"); await h.pick("Update them");
    const { sent, go } = held(sam);
    await h.press("Bring in 3");
    await sent(); api(kim).deals.update("a", { stage: "Lost" });
    await go(); await h.title("Done"); await agree();
    await h.says("1 record was changed at the same moment by someone else and stays as they have it.");
    expect(kim.list()).toBe("a:Lost,b:Won,New one:New");
    await h.press("Undo"); await h.title("Records"); await agree();
    expect(kim.list()).toBe("a:Lost,b:New");
  });
  it("a firm stays for the deal that stays", async () => {
    const { sam, kim, agree } = await team(), h = hand(sam);
    await h.bring("Name,Firm\r\nOne,Acme\r\nTwo,Baker\r\n"); await h.press("Bring in 2"); await h.title("Done"); await agree();
    const { sent, go } = held(sam), one = api(kim).deals.all()[0] as Rec;
    await h.press("Undo");
    await sent(); api(kim).deals.update(one.id, { note: "Kim's note" });
    await go(); await h.title("Records"); await agree();
    await wait(() => expect(api(kim).firms.all().map((f) => f.name)).toEqual(["Acme"]));
    expect(api(sam).deals.all().map((d) => d.firm)).toEqual([api(kim).firms.all()[0]?.id]);
  });
  it("when the connection goes in the middle, the page shows what is really there, and the next change of one takes nothing back", async () => {
    const { sam, kim, agree } = await team([deal("a"), deal("b")]), h = hand(sam);
    await h.table(); await h.press("Change a field"); h.choose("Stage", "Won");
    const { sent, go } = held(sam);
    await h.press("Change 2 deals");
    await sent(); api(kim).deals.update("a", { stage: "Lost", note: "Kim's note" });
    await go(); await h.says("stays as they have it"); await agree();
    api(sam).deals.update("a", { value: 4 });
    await agree();
    expect(api(kim).deals.get("a")).toMatchObject({ stage: "Lost", note: "Kim's note", value: 4 });
  });
});
