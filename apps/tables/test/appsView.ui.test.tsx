// @vitest-environment happy-dom
// Records of several apps the team made, seen in one list: making the view, opening a record in its app, changing one there, and what
// somebody sees who may only look or does not have an app. The apps are Mini's answers (host.ts, `made`); the room is in memory.
import type { AppRecordKind, AppRecordsRead } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeHost } from "./host";
import { createTeam } from "./teamRoom";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<typeof import("@mini/sdk")>()), get mini() { return fx.host.mini; } }));
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost(), team = createTeam();
fx.host = host;
let root: HTMLDivElement;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const name = (b: Element) => (b.getAttribute("aria-label") ?? b.querySelector(".t")?.textContent ?? b.textContent ?? "").trim();
const button = (words: string) => all("button, [role=menuitem]").find((b) => name(b) === words || b.textContent?.trim() === words);
const press = async (words: string) => { const b = button(words); if (!b) throw new Error(`no "${words}" among: ${all("button, [role=menuitem]").map(name).join(" | ")}`); await act(async () => { b.click(); }); await wait(); };
const type = async (el: HTMLInputElement, text: string) => { await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await wait(); };
const input = (label: string) => all("[role=dialog] label").find((l) => l.textContent?.startsWith(label))?.parentElement?.querySelector("input") as HTMLInputElement;
const dialog = () => document.querySelector("[role=dialog], [role=alertdialog]")?.textContent ?? "";
const line = () => document.querySelector(".line")?.textContent ?? "";
/** "New 2: Tap drips, Bolt" */
const list = () => all(".ap-list section").map((s) => `${s.getAttribute("aria-label")}: ${[...s.querySelectorAll(".ap-title")].map((t) => t.textContent).join(", ")}`);
const mount = async (role: "member" | "viewer" = "member") => { host.collab = team.collab; team.say({ ...team.scope({ role }), workspaceId: host.workspace }); await act(async () => { render(<App />, root); }); await wait(40); };

const REPAIRS: AppRecordKind = { app: "local.repairs", appName: "Repairs", table: "repairs", one: "repair", many: "repairs", title: "name", fields: [
  { name: "name", words: "name", type: "text" }, { name: "status", words: "status", type: "choice", options: ["New", "In progress", "Fixed"] }, { name: "takenBy", words: "taken by", type: "text" }, { name: "due", words: "due", type: "date" }, { name: "madeOn", words: "made on", type: "date" }] };
const LOANS: AppRecordKind = { app: "local.tools", appName: "Tool library", table: "loans", one: "loan", many: "loans", title: "tool", fields: [
  { name: "tool", words: "tool", type: "text" }, { name: "returned", words: "returned", type: "yesno" }, { name: "who", words: "who", type: "text" }] };
const share = (k: AppRecordKind, records: AppRecordsRead["records"], more: Partial<AppRecordsRead> = {}) => host.madeRecords.set(`${k.app}/${k.table}`, { state: "ready", records, mayWrite: true, people: ["Asha", "Ben"], ...more });
const ours = (from: AppRecordKind[] = [REPAIRS, LOANS]) => team.put("apps-views", "asha", "v:ours1", { name: "House work", by: { id: "asha", name: "Asha" }, at: Date.now() - 60_000, from: from.map(({ app, table, appName, many }) => ({ app, table, appName, many })) });
const open = async () => { await act(async () => { all(".files-open").find((b) => b.textContent?.includes("House work"))?.click(); }); await wait(40); };

beforeEach(() => {
  host.reset(); forgetPlaces(); team.reset();
  host.put("people.csv", "Name,Town\nAnu,Pune\n");
  host.made = [REPAIRS, LOANS];
  share(REPAIRS, [{ id: "r1", fields: { name: "Tap drips", status: "New", takenBy: "Asha", due: "2020-01-02" } }, { id: "r2", fields: { name: "Door", status: "In progress", takenBy: "", due: "" } }, { id: "r3", fields: { name: "Lamp", status: "Fixed", takenBy: "Ben", due: "" } }]);
  share(LOANS, [{ id: "t1", fields: { tool: "Drill", returned: false, who: "Ben" } }]);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { act(() => render(null, root)); for (const p of everyPlace()) p.desk.flush(); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); vi.restoreAllMocks(); await wait(1); });

describe("making one", () => {
  it("takes one press on the start screen and one in the dialog, and only what is in it is kept", async () => {
    await mount();
    await press("See several apps together…");
    expect(dialog()).toContain("Everyone in Flat 4 can open this view. The records stay in their apps.");
    expect(dialog()).toContain("With status, taken by, due");
    expect(input("Name of the view").value).toBe("Repairs and loans");
    await press("Make the view"); await wait(40);
    const [entry] = team.all("apps-views");
    expect(entry?.value).toMatchObject({ name: "Repairs and loans", by: { id: "me1", name: "Ben" }, from: [{ app: "local.repairs", table: "repairs", appName: "Repairs", many: "repairs" }, { app: "local.tools", table: "loans" }] });
    expect(JSON.stringify(entry)).not.toContain("Tap drips");
    expect(list()).toHaveLength(3);
    expect([host.title, host.onShow?.title, host.did.at(-1)?.words]).toEqual(["Repairs and loans", "Repairs and loans", "made it"]);
  });
  it("can leave a kind out and use another field", async () => {
    await mount(); await press("See several apps together…");
    await act(async () => { all('[role=dialog] input[type=checkbox]')[1]?.click(); }); await wait();
    expect(input("Name of the view").value).toBe("Repairs");
    await press("Change which fields of repairs are used");
    const date = all("[role=dialog] select").at(-1) as HTMLSelectElement;
    await act(async () => { date.value = "madeOn"; date.dispatchEvent(new Event("change", { bubbles: true })); }); await wait();
    expect(dialog()).toContain("With status, taken by, made on");
    await press("Make the view"); await wait(40);
    expect(team.all("apps-views")[0]?.value.from).toEqual([{ app: "local.repairs", table: "repairs", appName: "Repairs", many: "repairs", date: "madeOn" }]);
  });
  it("is not offered with fewer than two kinds, to somebody who may only look, or in a personal workspace", async () => {
    host.made = [REPAIRS]; await mount();
    expect(button("See several apps together…")).toBeUndefined();
    act(() => render(null, root)); host.made = [REPAIRS, LOANS]; await mount("viewer");
    expect(button("See several apps together…")).toBeUndefined();
    act(() => render(null, root)); host.made = null; await mount();
    expect([button("See several apps together…"), button("people.csvJan 1, 1970")?.tagName]).toEqual([undefined, "BUTTON"]);
  });
});

describe("the list", () => {
  it("shows the records of every app, and a press opens one in its own app", async () => {
    ours(); await mount(); await open();
    expect(list()).toEqual(["New, 1: Tap drips", "Not returned, 1: Drill", "In progress, 1: Door"]);
    await act(async () => { all(".ap-open").find((b) => b.textContent?.includes("Drill"))?.click(); });
    expect(host.openedItems).toEqual([{ app: "local.tools", key: "record:loans:t1", context: { workspace: "ws-a" } }]);
    expect(document.querySelector('[aria-label^="Due: "]')?.getAttribute("aria-label")).toMatch(/late\. Change it$/);
  });
  it("changes a record in its app, moves it at once, and takes it back with Undo", async () => {
    ours(); await mount(); await open();
    await act(async () => { all(".ap-status").find((b) => b.getAttribute("aria-label")?.startsWith("Status: New"))?.click(); }); await wait();
    await press("Fixed"); await wait(40);
    expect(host.madeChanges).toEqual([{ app: "local.repairs", table: "repairs", id: "r1", fields: { status: "Fixed" }, expect: { status: "New" } }]);
    expect(list().join()).not.toContain("Tap drips");
    expect(host.toasts.at(-1)).toEqual({ text: "“Tap drips” is Fixed now", action: "Undo" });
    await act(async () => { host.press(); }); await wait(40);
    expect(host.madeChanges.at(-1)).toMatchObject({ fields: { status: "New" }, expect: { status: "Fixed" } });
    expect(list().join()).toContain("New, 1: Tap drips");
  });
  it("says what the person saw, so that a teammate's newer value stays: with a menu open, and with Undo", async () => {
    ours(); await mount(); await open();
    const says = async (status: string) => { const read = host.madeRecords.get("local.repairs/repairs"); if (read) host.madeRecords.set("local.repairs/repairs", { ...read, records: read.records.map((r) => (r.id === "r1" ? { ...r, fields: { ...r.fields, status } } : r)) }); await act(async () => { host.madeTell(); }); await wait(40); };
    await act(async () => { all(".ap-status").find((b) => b.getAttribute("aria-label")?.startsWith("Status: New"))?.click(); }); await wait();
    await says("In progress");
    await press("Fixed"); await wait(40);
    expect(host.madeChanges.at(-1)).toMatchObject({ fields: { status: "Fixed" }, expect: { status: "New" } });
    await says("In progress");
    await act(async () => { host.press(); }); await wait(40);
    expect(host.madeChanges.at(-1)).toMatchObject({ fields: { status: "New" }, expect: { status: "Fixed" } });
  });
  it("puts a teammate or a day on one", async () => {
    ours(); await mount(); await open();
    const door = all(".ap-row").find((r) => r.textContent?.includes("Door")) as HTMLElement;
    await act(async () => { door.querySelector<HTMLElement>(".ap-who")?.click(); }); await wait();
    await press("Ben (you)");
    expect([host.madeChanges.at(-1)?.fields, host.toasts.at(-1)?.text]).toEqual([{ takenBy: "Ben" }, "“Door” is with you now"]);
    await act(async () => { all(".ap-row").find((r) => r.textContent?.includes("Door"))?.querySelector<HTMLElement>(".ap-date")?.click(); }); await wait();
    await press("Tomorrow");
    expect(host.madeChanges.at(-1)?.fields.due).toMatch(/^\d{4}-\d\d-\d\d$/);
    // A date is taken away with an empty one, never with null.
    await act(async () => { all(".ap-row").find((r) => r.textContent?.includes("Door"))?.querySelector<HTMLElement>(".ap-date")?.click(); }); await wait();
    await press("No date");
    expect(host.madeChanges.at(-1)?.fields).toEqual({ due: "" });
  });
  it("puts it back and says why when the app refused", async () => {
    ours(); await mount(); await open(); host.madeNo = "Asha changed this a moment ago. Look again before you change it.";
    await act(async () => { all(".ap-status").find((b) => b.getAttribute("aria-label")?.startsWith("Status: New"))?.click(); }); await wait();
    await press("In progress"); await wait(40);
    expect(host.toasts.at(-1)).toEqual({ text: host.madeNo, error: true });
    expect(list().join()).toContain("New, 1: Tap drips");
  });
  it("shows what somebody else changes in an app as it happens", async () => {
    ours(); await mount(); await open();
    share(REPAIRS, [{ id: "r1", fields: { name: "Tap drips", status: "In progress", takenBy: "Asha", due: "" } }]);
    await act(async () => { host.madeTell(); }); await wait(40);
    expect(list().join()).toContain("In progress, 1: Tap drips");
  });
  it("narrows to one's own and to words, and remembers how it is looked at", async () => {
    ours(); await mount(); await open();
    await press("Only what is with me, 1");
    expect(list()).toEqual(["Not returned, 1: Drill"]);
    await press("Only what is with me, 1");
    await type(document.querySelector('[aria-label="Find in this view"]') as HTMLInputElement, "tap");
    expect(list()).toEqual(["New, 1: Tap drips"]);
    await type(document.querySelector('[aria-label="Find in this view"]') as HTMLInputElement, "zzz");
    expect(document.querySelector(".center")?.textContent).toContain("Nothing here has “zzz”.");
    await press("Show all of them");
    await press("In groups by status"); await press("Person");
    expect(list()).toEqual(["Asha, 1: Tap drips", "Ben, 1: Drill", "Nobody yet, 1: Door"]);
    await press("All tables"); await open();
    expect(list()).toEqual(["Asha, 1: Tap drips", "Ben, 1: Drill", "Nobody yet, 1: Door"]);
    await press("Show 1 finished");
    expect(list().join()).toContain("Lamp");
  });
});

describe("the keyboard in the list", () => {
  const MANY = Array.from({ length: 70 }, (_, i) => ({ id: `n${i}`, fields: { name: `Job ${i}`, status: "New", takenBy: "", due: "" } }));
  const status = (title: string) => all(".ap-row").find((r) => r.querySelector(".ap-title")?.textContent === title)?.querySelector<HTMLElement>(".ap-status") as HTMLElement;
  const at = () => document.activeElement?.closest(".ap-row")?.querySelector(".ap-title")?.textContent;
  const finish = async (title: string) => { const s = status(title); s.focus(); await act(async () => { s.click(); }); await wait(); await press("Fixed"); await wait(40); };
  beforeEach(() => { vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList); share(REPAIRS, MANY); host.made = [REPAIRS]; ours([REPAIRS]); });
  it("goes on at the first row that Show more or Show finished brought", async () => {
    await mount(); await open();
    button("Show 10 more")?.focus(); await press("Show 10 more");
    expect([all(".ap-row").length, at()]).toEqual([70, all(".ap-title")[60]?.textContent]);
    await finish("Job 3");
    button("Show 1 finished")?.focus(); await press("Show 1 finished");
    expect(at()).toBe("Job 3");
  });
  it("goes on at the row in the place of the one that is finished, not at the top", async () => {
    await mount(); await open();
    const next = all(".ap-title")[31]?.textContent, done = all(".ap-title")[30]?.textContent ?? ""; await finish(done);
    expect([status(done), at()]).toEqual([undefined, next]);
  });
  it("stays in another part of Mini when a teammate's change draws the list again", async () => {
    share(REPAIRS, MANY.slice(0, 5)); await mount(); await open();
    const s = status("Job 2"); s.focus(); await act(async () => { s.click(); }); await wait(); await press("In progress"); await wait(40);
    expect(at()).toBe("Job 2");
    // The keyboard goes to the sidebar: nothing in this frame has it.
    vi.spyOn(document, "hasFocus").mockReturnValue(false); (document.activeElement as HTMLElement).blur();
    share(REPAIRS, MANY.slice(0, 4)); await act(async () => { host.madeTell(); }); await wait(40);
    expect(document.activeElement).toBe(document.body);
  });
});

describe("what somebody may, and what is missing", () => {
  it("has words and no buttons for one who may only look", async () => {
    for (const k of [REPAIRS, LOANS]) { const r = host.madeRecords.get(`${k.app}/${k.table}`); if (r) host.madeRecords.set(`${k.app}/${k.table}`, { ...r, mayWrite: false }); }
    ours(); await mount("viewer"); await open();
    expect(line()).toBe("You can look at these records but not change them.");
    expect(all("button.ap-cell")).toEqual([]);
    expect(all(".ap-open").length).toBe(3);
    await press("More");
    expect([button("Change this view…"), button("Take it off…")]).toEqual([undefined, undefined]);
  });
  it("offers a change on one's own record only, where the app's people chose that", async () => {
    share(REPAIRS, [{ id: "r1", fields: { name: "Tap drips", status: "New", takenBy: "", due: "" }, locked: true }, { id: "r2", fields: { name: "Door", status: "New", takenBy: "", due: "" } }]);
    host.made = [REPAIRS]; ours([REPAIRS]); await mount(); await open();
    expect(line()).toBe("");
    const cells = (title: string) => all(".ap-row").find((r) => r.textContent?.includes(title))?.querySelectorAll("button.ap-cell").length;
    expect([cells("Tap drips"), cells("Door")]).toEqual([0, 3]);
    expect(all(".ap-cell[title*='you added']").length).toBeGreaterThan(0);
  });
  it("shows the rest when an app is not here or shares no more", async () => {
    host.made = [REPAIRS]; ours(); await mount(); await open();
    expect(list().join()).toContain("Tap drips");
    expect(line()).toContain("Loans from Tool library can’t be shown here");
    act(() => render(null, root)); host.made = [REPAIRS, LOANS]; share(LOANS, [], { state: "unshared" }); await mount(); await open();
    expect(line()).toBe("Loans from Tool library are not shared with you at the moment.");
    act(() => render(null, root)); share(LOANS, [], { state: "failed" }); await mount(); await open();
    expect(line()).toContain("Loans from Tool library could not be read just now.");
  });
  it("keeps an app somebody else has in the view when it is changed here", async () => {
    host.made = [REPAIRS]; ours(); await mount(); await open();
    await press("More"); await press("Change this view…");
    expect(dialog()).toContain("This app does not share them with you here.");
    await type(input("Name of the view"), "All jobs"); await press("Save"); await wait(40);
    expect(team.all("apps-views")[0]?.value).toMatchObject({ name: "All jobs", from: [{ app: "local.tools" }, { app: "local.repairs" }] });
  });
  it("changes nothing offline", async () => {
    share(REPAIRS, host.madeRecords.get("local.repairs/repairs")?.records ?? [], { state: "offline" }); ours([REPAIRS]); await mount(); await open();
    expect(line()).toBe("Offline. These are the records as you last saw them.");
    expect(all("button.ap-cell")).toEqual([]);
  });
  it("says what to do while the apps hold nothing", async () => {
    share(REPAIRS, []); share(LOANS, []); ours(); await mount(); await open();
    expect(document.querySelector(".center")?.textContent).toContain("Nothing here yet. What anyone adds in Repairs and Tool library shows up here.");
    await press("Open Repairs");
    expect(host.opened.at(-1)).toEqual({ app: "local.repairs", view: "main" });
  });
  it("is taken off by who made it, and comes back with Undo", async () => {
    team.put("apps-views", "me1", "v:mine1", { name: "House work", by: { id: "me1", name: "Ben" }, at: 1, from: [{ app: "local.repairs", table: "repairs", appName: "Repairs", many: "repairs" }] });
    await mount(); await open();
    await press("More"); await press("Take it off…");
    expect(dialog()).toContain("The records stay in their apps.");
    await press("Take it off"); await wait(40);
    expect(team.all("apps-views")).toEqual([]);
    await act(async () => { host.press(); }); await wait(40);
    expect(team.all("apps-views")).toHaveLength(1);
  });
  it("opens from a teammate's link, and says so when it is gone", async () => {
    ours(); await mount();
    await act(async () => { for (const f of host.openers) f("apps:ours1"); }); await wait(40);
    expect(host.title).toBe("House work");
    await act(async () => { for (const f of host.openers) f("apps:gone1"); }); await wait(40);
    expect(document.querySelector(".center")?.textContent).toContain("This view is not in Flat 4 any more.");
  });
});
