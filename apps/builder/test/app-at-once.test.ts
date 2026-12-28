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
  // Sharing puts the records there, over whatever was there.
  sam.blind = [];
  return { o, sam, kim, agree, there };
};
/** The words Mini gives a person back of what it could not save, each put away as it is read. */
const given = async (p: Person) => {
  const out: string[] = [], line = () => p.el("[data-mini-saves]")?.shadowRoot, press = (label: string) => [...(line()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label)?.click();
  Object.defineProperty(p.win.navigator, "clipboard", { value: { writeText: async (t: string) => void out.push(t) }, configurable: true });
  for (let n = 0; n < 20 && line()?.querySelector("section"); n++) { press("Copy it"); await pause(5); press("Got it"); await pause(5); }
  return out.join(" ");
};
/** What Mini asks a person about: both changed it, one of them with no connection. */
const asked = (p: Person) => JSON.stringify([...p.kv].filter(([k]) => k.includes("clash")).map(([, v]) => v));
const online = (p: Person) => { p.portal = "up"; p.win.dispatchEvent(new p.win.Event("online") as never); };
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
    await wait(() => expect(told(sam)).toContain("changed this first"));
    expect(await given(sam)).toContain("What Sam typed");
  });
  it("one changes what the other removes: whoever is second hears it", async () => {
    const { sam, kim, agree } = await team([deal("a"), deal("b")]), { sent, go } = held(sam);
    api(sam).deals.update("a", { note: "What Sam typed" });
    await sent(); api(kim).deals.remove("a");
    await go(); await agree();
    expect(api(sam).deals.all().map((d) => d.id)).toEqual(["b"]);
    await wait(() => expect(told(sam)).toContain("changed this first"));
    expect(await given(sam)).toContain("What Sam typed");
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
  it("deletes a firm with its links emptied, while the other works on the firm: all of it or nothing, so no link is lost", async () => {
    const { sam, kim, agree } = await team(), h = hand(sam);
    await h.bring("Name,Firm\r\nOne,Acme\r\nTwo,Acme\r\n"); await h.press("Bring in 2"); await h.title("Done"); await agree();
    const acme = api(kim).firms.all()[0] as Rec, hold = held(sam);
    await h.press("Done"); await h.table(); await h.press("Delete"); await h.press("Delete 1 firm");
    await hold.sent(); api(kim).firms.update(acme.id, { name: "Acme Ltd" });
    await hold.go(); await h.says("Nothing was changed. Someone else changed some of them at the same moment."); await agree();
    await wait(() => expect(api(kim).firms.all().map((f) => f.name)).toEqual(["Acme Ltd"]));
    for (const p of [sam, kim]) expect(api(p).deals.all().map((d) => d.firm)).toEqual([acme.id, acme.id]);
  });
  it("when the second half of an import is not taken, the first half goes, but not what the other did with it", async () => {
    const { sam, kim, agree } = await team([deal("a", { note: "x" })]), h = hand(sam);
    await h.bring("Name,Firm\r\nOne,Acme\r\nTwo,Baker\r\n");
    let go = (): void => undefined; sam.late = new Promise((r) => { go = r; }); sam.full = ".t-deals";
    await h.press("Bring in 2");
    await wait(() => expect(api(kim).firms.all()).toHaveLength(2));
    const acme = api(kim).firms.all().find((f) => f.name === "Acme") as Rec;
    api(kim).firms.update(acme.id, { name: "Acme Ltd" }); await pause(); sam.late = null; go();
    await h.title("It was not saved"); await agree();
    await wait(() => { for (const p of [sam, kim]) expect(api(p).firms.all().map((f) => f.name)).toEqual(["Acme Ltd"]); });
    expect(api(kim).deals.all().map((d) => d.name)).toEqual(["a"]);
  });
  it("the next change of one that stayed takes nothing back", async () => {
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

describe("one of them has no connection", () => {
  const away = async (kv = [deal("a"), deal("b")]) => {
    const t = await team(kv);
    t.sam.portal = "down";
    api(t.sam).deals.update("b", { value: 1 });
    await says(t.sam, "You are offline");
    return { ...t, back: async () => { online(t.sam); await wait(() => expect(t.sam.bar()).not.toContain("You are offline")); await t.agree(); await pause(); await t.agree(); } };
  };
  it("changes what the other removes: Sam is asked, with the words", async () => {
    const { sam, kim, back } = await away();
    api(sam).deals.update("a", { note: "What Sam typed" });
    api(kim).deals.remove("a");
    await back();
    expect(api(sam).deals.all().map((d) => `${d.id} ${d.value}`)).toEqual(["b 1"]);
    expect(asked(sam)).toContain("What Sam typed");
    expect(told(sam)).not.toContain("not saved");
  });
  it("removes what the other changes: it stays, and Sam is asked", async () => {
    const { sam, kim, back } = await away();
    api(sam).deals.remove("a");
    api(kim).deals.update("a", { note: "Kim's note" });
    await back();
    expect(api(sam).deals.get("a")?.note).toBe("Kim's note");
    expect(asked(sam)).toContain("del");
    expect(told(sam)).not.toContain("not saved");
  });
  it("removes it and takes that back, while the other changes it: the change stays, and there is nothing to ask", async () => {
    const { sam, kim, back } = await away(), gone = api(sam).deals.remove("a") as Rec;
    await pause();
    api(sam).deals.restore(gone);
    api(kim).deals.update("a", { note: "Kim's note" });
    await back();
    expect(api(sam).deals.get("a")?.note).toBe("Kim's note");
    expect(`${asked(sam)} ${told(sam)}`).not.toMatch(/"a"|first|not saved/);
  });
  it("changes it and takes that back, while the other changes the same field: the other's stays, and there is nothing to ask", async () => {
    const { sam, kim, back } = await away(), was = api(sam).deals.get("a") as Rec, now = api(sam).deals.update("a", { stage: "Won" });
    await pause();
    api(sam).deals.restore(was, now);
    api(kim).deals.update("a", { stage: "Lost" });
    await back();
    expect(api(sam).deals.get("a")?.stage).toBe("Lost");
    expect(`${asked(sam)} ${told(sam)}`).not.toMatch(/"a"|first|not saved/);
  });
  it("both remove it: it is gone, and nobody is asked", async () => {
    const { sam, kim, back } = await away();
    api(sam).deals.remove("a"); api(kim).deals.remove("a");
    await back();
    expect(api(sam).deals.all().map((d) => d.id)).toEqual(["b"]);
    expect(`${asked(sam)} ${told(sam)}`).not.toMatch(/"a"|first|not saved/);
  });
  it("an import, its Undo and a change of many wait for the connection, and say so", async () => {
    const t = await team([deal("a"), deal("b")]), h = hand(t.sam);
    await h.bring("Name,Stage\r\nOne,New\r\nTwo,New\r\n"); await h.press("Bring in 2"); await h.title("Done"); await t.agree();
    t.sam.portal = "down"; api(t.sam).deals.update("b", { value: 1 }); await says(t.sam, "You are offline");
    const two = api(t.kim).deals.all().find((d) => d.name === "Two") as Rec;
    api(t.kim).deals.update(two.id, { note: "Kim's note" });
    await h.press("Undo"); await h.says("Nothing was changed. You are offline.");
    expect(api(t.sam).deals.all()).toHaveLength(4);
    online(t.sam); await wait(() => expect(t.sam.bar()).not.toContain("You are offline")); await t.agree();
    await h.press("Undo"); await h.says("It is as it was before."); await t.agree();
    expect(api(t.sam).deals.all().map((d) => `${d.name} ${d.note}`)).toEqual(["a ", "b ", "Two Kim's note"]);
  });
});

/** The same acts in any order, with answers that come early or late: what holds for every one of them. */
describe("anything at once", () => {
  const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  // SEEDS=40 tries that many more orders.
  for (const [seed, offline] of Array.from({ length: 6 + Number(process.env.SEEDS ?? 0) }, (_, i) => [i + 1, i % 2 === 1] as const)) it(`round after round${offline ? ", with one of them often without a connection" : ""} (${seed})`, { timeout: 60_000 }, async () => {
    const { o, sam, kim, agree, there } = await team(["a", "b", "c", "d"].map((id) => deal(id))), next = random(seed), of = <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
    const landed = () => JSON.stringify(o.was);
    const undo = new Map<Person, (() => void)[]>([[sam, []], [kim, []]]);
    let n = 0;
    for (let round = 0; round < 25; round++) {
      const wrote: [Person, string, string][] = [], log: string[] = [];
      const act = (p: Person, who: string) => {
        const t = api(p).deals, r = of(t.all()), back = undo.get(p) as (() => void)[], what = of(["note", "note", "stage", "add", "remove", "undo", "undo", "two"]);
        log.push(`${who} ${what} ${r?.id}`);
        // What the same person changed again themselves, before it was sent, never had to arrive.
        const mine = (id: string) => { for (const w of wrote) if (w[0] === p && w[2] === id) w[2] = "again"; }, note = (id = "") => { const w = `${who}-${++n}-words`; if (id) mine(id); wrote.push([p, w, id]); return w; };
        if (what === "add" || !r) { const made = t.add({ name: `n${++n}`, note: note() }); wrote[wrote.length - 1]![2] = made.id; back.push(() => { mine(made.id); t.remove(made.id); }); }
        else if (what === "remove") { mine(r.id); const gone = t.remove(r.id) as Rec; back.push(() => void t.restore(gone)); }
        else if (what === "undo") back.pop()?.();
        else { const was = t.get(r.id) as Rec, now = t.update(r.id, what === "stage" ? { stage: of(["New", "Won", "Lost"]) } : what === "note" ? { note: note(r.id) } : { note: note(r.id), value: ++n }); back.push(() => { mine(r.id); t.restore(was, now); }); }
      };
      const slow = [sam, kim].map((p) => { const lets: (() => void)[] = []; if (next() < 0.5) p.hold = new Promise((r) => lets.push(r)); if (next() < 0.5) p.late = new Promise((r) => lets.push(r)); return async () => { await pause(next() * 30); p.hold = null; p.late = null; for (const go of lets) { go(); await pause(next() * 10); } }; });
      if (offline && next() < 0.5) sam.portal = "down";
      for (let i = 0; i < 4; i++) { const first = next() < 0.5; act(first ? sam : kim, first ? "sam" : "kim"); if (next() < 0.5) await pause(next() * 15); }
      await Promise.all(slow.map((go) => go())); await pause(30);
      if (sam.portal === "down") { online(sam); await wait(() => expect(sam.bar()).not.toContain("You are offline")); }
      await pause(40);
      try { await agree(); await pause(20); await agree(); } catch (e) { throw new Error(`round ${round}: ${log.join("; ")}\n${JSON.stringify(there())}\n${(e as Error).message}`); }
      // Whatever somebody typed was there for everyone, or they were given it back, or asked.
      const heard = new Map<Person, string>();
      for (const p of [sam, kim]) heard.set(p, `${await given(p)} ${asked(p)}`);
      for (const [p, w, id] of wrote) if (id !== "again" && !landed().includes(w) && !heard.get(p)?.includes(w)) throw new Error(`round ${round}: "${w}" is lost. ${log.join("; ")}`);
      expect([...sam.blind, ...kim.blind], log.join("; ")).toEqual([]);
    }
  });
});
