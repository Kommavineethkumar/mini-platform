// @vitest-environment happy-dom
// What Mini keeps beside a record's fields (its number, that it is archived, its steps, a pin and its place) together with everything
// that writes a record whole: a copy put back, Undo in Mini's own window, work that comes back, two people. In the page Builder ships.
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import type { AppDraft, Draft } from "../src/core/types";
import { office } from "./office";

type Rec = Record<string, unknown> & { id: string; what: string };
interface Table { all(): Rec[]; get(id: string): Rec | null; next(id: string): Rec | null; add(v: object): Rec; update(id: string, v: object): Rec; remove(id: string): Rec | null; archive(id: string): Rec; archived(): Rec[] }
interface Mini { hand(t: string): { pin(id: string, on: boolean): () => void; move(id: string, after: string | null, before: string | null): () => void; pinned(id: string): boolean; key(id: string): string }; steps(t: string, id: string): { list: { text: string; at: number | null; by: string }[]; set(id: string, on: boolean): void; add(text: string): void } | null }
const JOBS = { one: "job", title: "what", steps: ["Photos taken"], hidden: ["price"], fields: { no: "numbered: J-0001", what: "text!", due: "date", status: "choice: Planned | Doing | Done", price: "number", repeats: "repeat: due" } };
const html = `<!doctype html><html><head><title>Jobs</title></head><body><main class="page"><ul id="list"></ul><input id="name"></main>
<script type="application/json" data-mini-tables>${JSON.stringify({ jobs: JOBS })}</script><script>
const jobs = mini.table("jobs"), list = document.getElementById("list");
window.api = { jobs, mini };
const draw = () => { list.textContent = jobs.all().map((j) => j.no + " " + j.what + " " + j.status).join(", "); };
jobs.onChange(draw); draw();
document.body.setAttribute("data-started", "");
</script></body></html>`;
const draft: Draft = withApp(draftOf("focus"), { html, header: { name: "Jobs", description: "Jobs.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} } as AppDraft);
const wait = (what: () => void) => vi.waitFor(what, { timeout: 10_000, interval: 10 });
const pause = (ms = 60) => new Promise((r) => setTimeout(r, ms));

type Person = ReturnType<ReturnType<typeof office>["person"]>;
const api = (p: Person) => (p.win as unknown as { api: { jobs: Table; mini: Mini } }).api;
const job = (id: string, more: object = {}): [string, unknown] => [`tb:jobs:${id}`, { id, createdAt: Number.parseInt(id, 36), updatedAt: 1, what: id, due: "2099-01-05", status: "Planned", price: null, repeats: "Does not repeat", ...more }];
const alone = async (kv: [string, unknown][] = []) => {
  const p = office(draft).person("Me", "member", { team: false, kv });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  return p;
};
const says = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
const team = async (kv: [string, unknown][] = []) => {
  const o = office(draft, { merges: true }), sam = o.person("Sam", "member", { kv }), kim = o.person("Kim");
  await says(sam, "Only you"); sam.press("Share"); await says(sam, "Share this app"); sam.press(kv.length ? `Share with my ${kv.length} records` : "Share with Sales"); await says(sam, "Shared with Sales");
  await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with Sales");
  return { o, sam, kim };
};
const stored = (p: Person, id: string) => p.kv.get(`tb:jobs:${id}`) as Rec | undefined;

/** Mini's Records window in the app, as a person uses it. */
function hand(p: Person) {
  const shadow = (s: string) => p.el(s)?.shadowRoot as unknown as ShadowRoot;
  const inside = () => shadow("[data-mini-records-window]"), dialog = () => inside().querySelector("dialog") as HTMLDialogElement;
  const way = () => shadow("[data-mini-records]")?.querySelector("button") as HTMLButtonElement;
  const find = (label: string) => [...dialog().querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(label) && !b.disabled);
  const send = (el: Element | null | undefined, type: string) => void el?.dispatchEvent(new p.win.Event(type, { bubbles: true, cancelable: true }) as never);
  return {
    text: () => dialog().textContent ?? "",
    title: (t: string) => wait(() => expect(inside().querySelector("h2")?.textContent).toBe(t)),
    says: (words: string) => wait(() => expect(dialog().textContent).toContain(words)),
    open: async () => { await wait(() => { expect(way()).toBeTruthy(); expect(way().hidden).toBe(false); }); p.el("#name").focus(); way().click(); },
    press: async (label: string) => { await wait(() => { if (!find(label)) throw new Error(`no "${label}" in "${dialog().textContent}"`); }); find(label)?.click(); },
    choose: (name: string, option: string) => {
      const s = [...dialog().querySelectorAll("select")].find((x) => x.getAttribute("aria-label") === name) as HTMLSelectElement;
      s.selectedIndex = [...s.options].findIndex((o) => o.textContent === option);
      send(s, "change");
    },
    all: async () => { const sheet = await vi.waitFor(() => { const s = dialog().querySelector(".sheet"); if (!s) throw new Error(dialog().textContent ?? ""); return s; }); sheet.dispatchEvent(new p.win.KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true }) as never); },
    give: async (text: string) => {
      const input = inside().querySelector('input[type="file"]') as HTMLInputElement, bytes = new TextEncoder().encode(text);
      Object.defineProperty(input, "files", { value: [{ name: "copy.json", size: bytes.length, arrayBuffer: async () => bytes.buffer, text: async () => text }] });
      send(input, "change");
    },
  };
}
const copyOf = async (p: Person) => {
  const h = hand(p);
  await h.open(); await h.press("Save a copy of everything");
  await wait(() => expect(p.saved).toHaveLength(1));
  return (p.saved[0] as { text(): Promise<string> }).text();
};
const putBack = async (p: Person, text: string, go: string, how?: string) => {
  const h = hand(p);
  await h.open(); if (h.text().startsWith("Bring in from")) await h.press("Back");
  await h.press("Put a copy back"); await h.give(text); await h.title("Put a copy back");
  if (how) { const box = [...(p.el("[data-mini-records-window]")?.shadowRoot?.querySelectorAll("label") ?? [])].find((l) => l.textContent?.startsWith(how))?.querySelector("input"); if (box) { box.checked = true; box.dispatchEvent(new p.win.Event("change") as never); } }
  await h.press(go); await h.title("Done"); await h.press("Done");
};

describe("a copy that is put back", () => {
  it("has the numbers, the archived ones, the steps, the pins and what is hidden", async () => {
    const p = await alone([job("a", { price: 12 }), job("b"), job("c")]);
    await wait(() => expect(p.el("#list").textContent).toBe("J-0001 a Planned, J-0002 b Planned, J-0003 c Planned"));
    api(p).jobs.remove("a");
    api(p).jobs.archive("b");
    api(p).mini.steps("jobs", "c")?.set("photos-taken", true);
    api(p).mini.hand("jobs").pin("c", true);
    api(p).jobs.add({ what: "d" });
    await pause(300);
    const text = await copyOf(p);

    const q = await alone();
    await putBack(q, text, "Add 3");
    await wait(() => expect(q.el("#list").textContent).toBe("J-0003 c Planned, J-0004 d Planned"));
    expect(api(q).jobs.archived().map((j) => `${j.no} ${j.what}`)).toEqual(["J-0002 b"]);
    expect(api(q).mini.steps("jobs", "c")?.list.map((s) => s.at !== null)).toEqual([true]);
    expect(api(q).mini.hand("jobs").pinned("c")).toBe(true);
    // The next one goes on from the highest in the copy.
    expect(api(q).jobs.add({ what: "e" }).no).toBe("J-0005");

    // Only what stands beside the fields is another: that is put back too.
    api(p).mini.hand("jobs").pin("c", false);
    await pause(300);
    await putBack(p, text, "Replace everything", "Replace everything");
    await wait(() => expect(api(p).mini.hand("jobs").pinned("c")).toBe(true));
  }, 30_000);
  it("keeps what a field that is hidden here holds", async () => {
    const p = await alone([job("a", { price: 12 })]), text = await copyOf(p), q = await alone();
    await putBack(q, text, "Add 1");
    await wait(() => expect(stored(q, "a")?.price).toBe(12));
  }, 20_000);
  it("asks the team for its numbers, where somebody else's may have them", async () => {
    const p = await alone([job("a"), job("b")]);
    await wait(() => expect(p.el("#list").textContent).toContain("J-0002 b"));
    await pause(300);
    const text = await copyOf(p), { sam, kim } = await team();
    api(kim).jobs.add({ what: "Kim's" });
    await wait(() => expect(sam.el("#list").textContent).toBe("J-0001 Kim's Planned"));
    await putBack(sam, text, "Add 2");
    for (const who of [sam, kim]) await wait(() => expect(api(who).jobs.all().map((j) => `${j.no} ${j.what}`).sort()).toEqual(["J-0001 Kim's", "J-0002 b", "J-0003 a"]));
  }, 30_000);
});

describe("a spreadsheet with one that is archived here", () => {
  it("says so before anything is brought in, since the list does not show it", async () => {
    const p = await alone([job("a"), job("b")]), h = hand(p);
    api(p).jobs.archive("a");
    await h.open(); await h.press("Bring in from");
    const csv = "What,Status\r\na,Doing\r\nb,Doing\r\nnew,Doing\r\n", bytes = new TextEncoder().encode(csv), e = new p.win.Event("drop", { bubbles: true, cancelable: true }) as unknown as { dataTransfer: unknown };
    e.dataTransfer = { files: [{ name: "jobs.csv", size: bytes.length, arrayBuffer: async () => bytes.buffer, text: async () => csv }] };
    const drop = () => p.el("[data-mini-records-window]")?.shadowRoot?.querySelector(".drop");
    await wait(() => expect(drop()).toBeTruthy());
    drop()?.dispatchEvent(e as never);
    await h.title("Match the columns"); await h.press("Next"); await h.title("Check before you bring them in");
    expect(h.text()).toContain("2 of these jobs are here already1 of them is archived, so the app's lists do not show it.");
  }, 20_000);
});

describe("work that comes back, pinned to the top", () => {
  it("is pinned once: the next one takes the pin, and gives it back when the finished one is opened again", async () => {
    const p = await alone([job("a", { repeats: "Every week" }), job("b")]), pins = () => api(p).jobs.all().filter((j) => api(p).mini.hand("jobs").pinned(j.id)).map((j) => j.due);
    api(p).mini.hand("jobs").pin("a", true);
    api(p).mini.steps("jobs", "a")?.set("photos-taken", true);
    api(p).jobs.update("a", { status: "Done" });
    expect(pins()).toEqual(["2099-01-12"]);
    api(p).jobs.update("a", { status: "Planned" });
    expect(api(p).jobs.next("a")).toBeNull();
    expect(pins()).toEqual(["2099-01-05"]);
  }, 20_000);
});

const offline = (p: Person) => { p.portal = "down"; p.win.dispatchEvent(new p.win.Event("offline") as never); };
const online = (p: Person) => { p.portal = "up"; p.win.dispatchEvent(new p.win.Event("online") as never); };
describe("a pin or a place in the list, and somebody else who removes the record", () => {
  it("is not worth a question: it is gone, whoever of the two had no connection", async () => {
    const { sam, kim } = await team([job("a"), job("b"), job("c")]);
    for (const p of [sam, kim]) await wait(() => expect(p.el("#list").textContent).toContain("J-0003 c"));
    offline(sam);
    api(sam).mini.hand("jobs").pin("a", true);
    api(sam).jobs.remove("b");
    await pause(200);
    api(kim).jobs.remove("a");
    api(kim).mini.hand("jobs").pin("b", true);
    await pause(200);
    online(sam);
    for (const p of [sam, kim]) await wait(() => expect(api(p).jobs.all().map((j) => j.what)).toEqual(["c"]));
    await pause(300);
    for (const p of [sam, kim]) expect(p.bar()).not.toContain("both changed");
  }, 30_000);
  it("is no news either", async () => {
    const { sam, kim } = await team([job("a"), job("b")]);
    await wait(() => expect(kim.el("#list").textContent).toContain("J-0002 b"));
    await pause(3300); // on screen for three seconds: seen
    api(sam).mini.hand("jobs").pin("a", true);
    await wait(() => expect(api(kim).mini.hand("jobs").pinned("a")).toBe(true));
    await pause(200);
    expect(kim.bar()).not.toContain("new change");
    api(sam).jobs.update("a", { status: "Doing" });
    await says(kim, "1 new change");
  }, 30_000);
});

describe("Undo in the Records window", () => {
  it("leaves a step that was ticked and a pin that was set since", async () => {
    const p = await alone([job("a"), job("b")]), h = hand(p);
    await h.open(); await h.press("Open the table"); await h.all();
    await h.press("Change a field"); h.choose("Field to change", "Status"); h.choose("Status", "Doing"); await h.press("Change 2 jobs");
    await h.says("Status is now Doing in 2 jobs.");
    api(p).mini.steps("jobs", "a")?.set("photos-taken", true);
    api(p).mini.hand("jobs").pin("b", true);
    await pause(100);
    await h.press("Undo"); await h.says("It is as it was before.");
    await wait(() => expect(api(p).jobs.all().map((j) => j.status)).toEqual(["Planned", "Planned"]));
    expect(api(p).mini.steps("jobs", "a")?.list[0]?.at).not.toBeNull();
    expect(api(p).mini.hand("jobs").pinned("b")).toBe(true);
  }, 20_000);
});
