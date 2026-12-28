// @vitest-environment happy-dom
// "From the team's apps" on a project's Home: what a card says and where it leads, putting one on in one press, taking it off and back,
// and who is shown no button. What each person may see is worked out in Mini's window (ui/shell/src/state/projectPins.test.ts).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppPin, AppPinsRead, PinApp } from "@mini/sdk";
import type { ProjectRow } from "./projects";
import { nothingWords, whenWords } from "./appPins";

const fx = vi.hoisted(() => ({ on: null as null | ((r: unknown) => void), stops: 0, watched: [] as unknown[], openView: vi.fn(), openItem: vi.fn(), add: vi.fn(), remove: vi.fn() }));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: { context: {}, shared: { openItem: fx.openItem }, ui: { openView: fx.openView }, appPins: { watch: (c: unknown, on: (r: unknown) => void) => { fx.watched.push(c); fx.on = on; return () => { fx.stops++; }; }, add: fx.add, remove: fx.remove } },
}));
vi.mock("./session", () => ({ useSession: () => ({ account: "acct", me: { user: { id: "me", name: "Asha" } }, org: { id: "org_1", name: "Acme" } }) }));
const { AppPins } = await import("./sections/AppPins");
const { ToastHost } = await import("./kitx");

const ROW = { key: "p1", projectId: "p1", workspaceId: "acct/ws1", name: "Launch", status: "active" } as unknown as ProjectRow, TODAY = "2027-01-14";
const CONTEXT = { account: "acct", org: "org_1", workspace: "acct/ws1", project: "p1" };
const base = { app: "local.repairs", table: "repairs", appName: "Repair desk", many: "repairs", state: "ready" as const };
const LIST: AppPin = { ...base, id: "a", show: "open", label: "Open repairs", value: 7, late: 1, mine: true, rows: [{ id: "r1", title: "Door", when: "2027-01-12", late: true, at: "Doing" }, { id: "r2", title: "Printer", when: "2027-01-15T14:30", at: "New" }, { id: "r3", title: "Kettle" }] };
const NUMBER: AppPin = { ...base, id: "b", show: "sum", field: "cost", label: "Total cost", value: 12345.5 };
const STAGES: AppPin = { ...base, id: "c", show: "by", field: "status", label: "Repairs by status", value: 5, stages: [{ name: "New", count: 4 }, { name: "Done", count: 1 }] };
const DESK: PinApp = { app: "local.repairs", appName: "Repair desk", offers: [{ app: "local.repairs", table: "repairs", show: "open", label: "Open repairs", on: true }, { app: "local.repairs", table: "repairs", show: "all", label: "All repairs" }] };
const KIT: PinApp = { app: "local.kit", appName: "Kit list", offers: [{ app: "local.kit", table: "kit", show: "new", label: "Newest kit" }] };

const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (row: ProjectRow = ROW, today = TODAY) => { await act(async () => { render(<><AppPins row={row} today={today} /><ToastHost /></>, root); }); await settle(); };
const says = async (r: Partial<AppPinsRead>) => { await act(async () => { fx.on?.({ state: "ready", pins: [], apps: [], ...r }); }); await settle(); };
const button = (name: string | RegExp) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => { const t = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? t === name : name.test(t); });
const press = async (name: string | RegExp) => { const b = button(name); if (!b) throw new Error(`no ${name} in ${document.body.innerHTML}`); await act(async () => { b.click(); }); await settle(); };

beforeEach(() => { fx.on = null; fx.stops = 0; fx.watched = []; fx.add.mockResolvedValue({ ok: true }); fx.remove.mockResolvedValue({ ok: true }); });
afterEach(async () => { render(null, root); await settle(); vi.clearAllMocks(); });

describe("the cards", () => {
  it("say how it is, and lead to the record or the app", async () => {
    await show(); await says({ pins: [LIST, NUMBER, STAGES] });
    expect(fx.watched).toEqual([CONTEXT]);
    expect(root.querySelector("h3")?.textContent).toBe("From the team’s apps");
    expect(button(/^Door/)?.getAttribute("aria-label")).toBe("Door. Doing. 2 days late. Open in Repair desk");
    expect(button(/^Printer/)?.textContent).toMatch(/^PrinterNewTomorrow 2:30\sPM$/);
    expect(button(/^Open repairs/)?.getAttribute("aria-label")).toBe("Open repairs. 7, 1 late. Open Repair desk");
    expect(button(/^Total cost/)?.getAttribute("aria-label")).toBe("Total cost. 12,345.5. Open Repair desk");
    expect([...root.querySelectorAll(".pt-pin-stages > li")].map((x) => x.textContent)).toEqual(["New4", "Done1"]);
    await press(/^Door/);
    expect(fx.openItem).toHaveBeenCalledWith({ app: "local.repairs", key: "record:repairs:r1", context: CONTEXT });
    await press("4 more in Repair desk");
    expect(fx.openView).toHaveBeenCalledWith({ app: "local.repairs", view: "main", context: CONTEXT });
  });
  it("say when there is nothing, when one could not be read, and when it is from before", async () => {
    await show(); await says({ pins: [{ ...LIST, value: 0, rows: [] }, { ...NUMBER, state: "failed", value: 0 }, { ...STAGES, state: "gone", stages: undefined, mine: true } as AppPin] });
    expect(root.textContent).toContain("No open repairs.");
    expect(root.textContent).toContain("It could not be read just now.");
    expect(root.textContent).toContain("Repair desk does not keep this any more.");
    await says({ pins: [{ ...LIST, state: "offline" }] });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("You are offline. This is how it was last time.");
    // Nobody could be asked: what was there stays, and it says so.
    await says({ state: "failed" });
    expect(root.textContent).toContain("Door");
    expect(root.textContent).toContain("This could not be brought up to date.");
  });
  it("are asked for again on a new day", async () => {
    await show(); await says({ pins: [LIST] });
    await show(ROW, "2027-01-15");
    expect([fx.watched.length, fx.stops]).toEqual([2, 1]);
  });
});

describe("who may change it", () => {
  it("is shown nothing to press without anything to add or take off, and nothing at all on an empty page", async () => {
    await show(); await says({ pins: [{ ...LIST, mine: undefined } as AppPin] });
    expect(button("Add")).toBeUndefined();
    expect(button(/^Take /)).toBeUndefined();
    await says({});
    expect(root.querySelector("section")).toBeNull();
    await says({ state: "none" });
    expect(root.querySelector("section")).toBeNull();
  });
  it("puts one on in one press", async () => {
    await show(); await says({ apps: [DESK, KIT] });
    expect(root.textContent).toContain("Show a list or a number from an app your team made.");
    await press("Add");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("People here who can see Repair desk will see it too.");
    expect(button(/^Open repairs/)?.disabled).toBe(true);
    await press("All repairs");
    expect(fx.add).toHaveBeenCalledWith(CONTEXT, { app: "local.repairs", table: "repairs", show: "all" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("keeps the choice open and says why when it was not done", async () => {
    fx.add.mockResolvedValue({ ok: false, says: "Take one off first." });
    await show(); await says({ apps: [KIT] });
    await press("Add"); await press("Newest kit");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(root.textContent).toContain("Take one off first.");
  });
  it("takes one off, and puts it back", async () => {
    await show(); await says({ pins: [LIST, { ...NUMBER, mine: true }], apps: [DESK] });
    await press("Take Total cost off this page");
    expect(fx.remove).toHaveBeenCalledWith(CONTEXT, expect.objectContaining({ id: "b" }));
    await press("Undo");
    expect(fx.add).toHaveBeenCalledWith(CONTEXT, { app: "local.repairs", table: "repairs", show: "sum", field: "cost" });
  });
  it("adds nothing to a project that is closed", async () => {
    await show({ ...ROW, status: "completed" } as ProjectRow); await says({ pins: [LIST], apps: [DESK] });
    expect(button("Add")).toBeUndefined();
    expect(root.textContent).toContain("Door");
  });
});

describe("words", () => {
  it("say a day as people do, and never that it is due", () => {
    const w = (when: string, late?: true) => whenWords({ when, ...(late ? { late } : {}) }, TODAY);
    expect([w("2027-01-14"), w("2027-01-15"), w("2027-01-18"), w("2027-01-30"), w("2026-12-01"), w("2027-01-13", true), w("2027-01-14T08:00", true)]).toEqual(["Today", "Tomorrow", "Monday", "Jan 30", "Dec 1, 2026", "1 day late", "Late today"]);
    expect(whenWords({}, TODAY)).toBe("");
    expect(nothingWords({ show: "next", many: "visits" })).toBe("Nothing coming up.");
  });
});
