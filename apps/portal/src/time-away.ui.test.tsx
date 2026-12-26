// @vitest-environment happy-dom
// Time away over a pretend portal that keeps what it is told: the view in People, the form, who covers, a person's sheet, giving a task,
// a direct conversation and Home; and nothing at all for a guest or on a portal without it.
import { type ComponentChildren, h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { addDays, isoDay } from "./projects";
import type { Away } from "./timeAway";

const fx = vi.hoisted(() => ({
  request: vi.fn(), events: new Set<(e: object) => void>(), go: vi.fn(), role: "member", params: {} as Record<string, string>, people: [] as unknown[],
}));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: { portal: { request: fx.request }, context: { workspace: "acct/ws1" }, ui: { openView: () => {} }, on: (kind: string, f: (e: object) => void) => { if (kind !== "portal.event") return () => {}; fx.events.add(f); return () => { fx.events.delete(f); }; } },
}));
vi.mock("./session", async (orig) => ({ ...(await orig<typeof import("./session")>()), useLive: () => {}, useSession: () => ({
  account: "acct", role: fx.role, isAdmin: false, isOperator: false, me: { user: { id: "me", name: "Asha", email: "asha@acme.test" } }, people: fx.people, nameOf: (id: string) => id,
  nav: { section: "people", params: fx.params }, go: fx.go, reloadPeople: async () => {},
  org: { id: "acct/org_1", name: "Acme", role: fx.role, workspaces: [{ id: "acct/ws1", name: "Design", role: "member", projects: [] }, { id: "acct/ws2", name: "Sales", role: "member", projects: [] }] },
}) }));
const { People } = await import("./sections/People");
const { PersonSheet } = await import("./sections/PersonSheet");
const { HomeAway } = await import("./sections/HomeAway");
const { AwayInTalk } = await import("./sections/AwayNote");
const { useSession } = await import("./session");
const { ToastHost } = await import("./kitx");
const { clearPortalGetCache, setAccount } = await import("./portal");

const today = isoDay(), day = (n: number) => addDays(today, n);
const person = (userId: string, name: string, ...teams: string[]) => ({ userId, name, email: `${userId}@acme.test`, role: "member", status: "active", teams: teams.map((id) => ({ workspaceId: id, name: id === "ws1" ? "Design" : "Sales", role: "member", lead: false })) });
const mia = person("mia", "Mia", "ws1"), ravi = person("ravi", "Ravi", "ws1"), sol = person("sol", "Sol", "ws2"), asha = person("me", "Asha", "ws1", "ws2");
const gus = { ...person("gus", "Gus", "ws1"), role: "guest" };
const entry = (id: string, who: { userId: string; name: string }, from: number, until: number, o: Partial<Away> = {}): Away => ({ id, userId: who.userId, name: who.name, from: day(from), until: day(until), fromNoon: false, untilNoon: false, note: "", cover: null, ...o });
const byRavi = { cover: { userId: "ravi", name: "Ravi" } };
let kept: Away[] | Error = [], earlier: Away[] = [], writes: unknown[][] = [], refuse: Error | null = null;

const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (what: ComponentChildren) => { await act(async () => { render(<>{what}<ToastHost /></>, root); }); await settle(); };
const text = () => document.body.textContent ?? "";
const button = (name: string | RegExp) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => { const said = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? said === name : name.test(said); });
const press = async (name: string | RegExp) => { const b = button(name); if (!b) throw new Error(`no ${name} in ${text()}`); await act(async () => { b.click(); }); await settle(); };
const field = (label: string) => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent === label); return document.getElementById(l?.getAttribute("for") ?? "") as HTMLInputElement; };
const type = async (label: string, value: string) => { const f = field(label); await act(async () => { f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
/** The one main button of the open form. */
const save = async () => { await act(async () => { [...document.querySelectorAll<HTMLButtonElement>(".mini-dialog button")].find((b) => b.textContent === "Add time away")?.click(); }); await settle(); };
const awayView = () => { fx.params = { view: "away" }; return show(h(People, {})); };

beforeEach(() => {
  setAccount("acct"); clearPortalGetCache();
  kept = []; earlier = []; writes = []; refuse = null;
  Object.assign(fx, { role: "member", params: {}, people: [mia, ravi, sol, asha] });
  fx.request.mockImplementation(async (_a: string, method: string, path: string, body?: object) => {
    if (path.includes("/time-away")) {
      if (method === "GET") { if (kept instanceof Error) throw kept; return { away: kept, earlier, more: false, mayEnter: true }; }
      writes.push([method, path.replace("/orgs/org_1/time-away", ""), body]);
      if (refuse) throw refuse;
      const list = kept as Away[], id = path.split("/")[4], { coverId, ...rest } = (body ?? {}) as { coverId?: string };
      const cover = coverId === undefined ? {} : { cover: coverId ? { userId: coverId, name: "Ravi" } : null };
      if (method === "DELETE") kept = list.filter((a) => a.id !== id);
      else if (path.endsWith("/cover")) kept = list.map((a) => (a.id !== id ? a : (body as { answer: string }).answer === "seen" ? { ...a, coverSeen: true } : { ...a, cover: null }));
      else if (method === "POST") kept = [...list, { ...entry("new", asha, 0, 0), ...rest, ...cover }];
      else kept = list.map((a) => (a.id === id ? { ...a, ...rest, ...cover } : a));
      return { entry: (kept as Away[]).find((a) => a.id === (id ?? "new")) ?? null };
    }
    if (path.includes("/people")) return { people: [mia, ravi, sol, asha, gus] };
    if (path.includes("/members")) return { members: [mia, ravi, sol, asha] };
    return { tasks: [], entries: {} };
  });
});
afterEach(() => { act(() => render(null, root)); vi.clearAllMocks(); });

it("enters days with a note and who covers, shows what the team will see, and asks for no reason", async () => {
  await awayView();
  expect(text()).toContain("Nothing ahead.");
  await press("Add time away");
  expect(field("Note (optional)").placeholder).toBe("Anything your team should know, like where the files are");
  expect(text()).not.toMatch(/reason|sick|holiday|vacation/i);
  await type("Last day away", day(3));
  await type("Note (optional)", "Files are in the team folder");
  // Guests and the person themselves are not offered.
  await act(async () => { field("Who covers for you (optional)").click(); });
  await settle();
  expect([...document.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual(["Nobody", expect.stringContaining("Mia"), expect.stringContaining("Ravi"), expect.stringContaining("Sol")]);
  await act(async () => { ([...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes("Ravi")))?.click(); });
  await settle();
  expect(document.querySelector(".ta-see")?.textContent).toMatch(/Asha.*Away until .*Ravi covers\..*Files are in the team folder.*4 days/);
  await save();
  expect(writes).toEqual([["POST", "", { from: today, until: day(3), fromNoon: false, untilNoon: false, note: "Files are in the team folder", coverId: "ravi" }]]);
  expect(document.querySelector(".mini-dialog")).toBeNull();
  expect(document.querySelector('[aria-label="Your time away"]')?.textContent).toMatch(/Away now.*4 days.*Ravi covers/);
  expect(document.querySelector(".ta-bar[data-now]")?.getAttribute("aria-label")).toMatch(/^Asha, away .*Ravi covers$/);
  expect(text()).toContain("Asha is away today.");
});

it("says beside the field what is wrong, and keeps what was typed when the portal refuses", async () => {
  kept = [entry("a", asha, 0, 1)];
  await awayView();
  await press(/^Add time away$/);
  // It begins on the first free day.
  expect(field("First day away").value).toBe(day(2));
  await type("First day away", day(1));
  await save();
  expect(document.querySelector(".mini-dialog")?.textContent).toContain("You are already away");
  expect(writes).toEqual([]);
  await type("First day away", day(4));
  await type("Note (optional)", "Back soon");
  refuse = new MiniApiError("upstream_error", "The portal did not answer.", 502);
  await save();
  expect(document.querySelector('.mini-dialog [role="alert"]')?.textContent).toContain("Not saved.");
  expect(field("Note (optional)").value).toBe("Back soon");
});

it("ends it when the person is back, cancels it, and takes both back", async () => {
  kept = [entry("a", asha, -4, 3), entry("b", asha, 20, 22, { coverDeclined: { userId: "ravi", name: "Ravi" } })];
  await awayView();
  expect(text()).toContain("Ravi cannot cover these days.");
  await press("I am back");
  expect(writes.at(-1)).toEqual(["PATCH", "/a", { until: day(-1), untilNoon: false }]);
  await press("Undo");
  expect(writes.at(-1)).toEqual(["PATCH", "/a", { until: day(3), untilNoon: false }]);
  await press(/^Cancel time away/);
  expect(writes.at(-1)?.slice(0, 2)).toEqual(["DELETE", "/a"]);
  expect(document.querySelectorAll('[aria-label="Your time away"] > li')).toHaveLength(1);
});

it("tells whoever covers for whom and when, on the view and on Home until they answer", async () => {
  kept = [entry("a", mia, 2, 6, { cover: { userId: "me", name: "Asha" }, coverSeen: false, note: "Call the front desk" })];
  await show(<HomeAway />);
  expect(text()).toMatch(/Mia asks you to cover.*In 2 days.*5 days.*Call the front desk/);
  await press("I can cover for Mia");
  expect(writes).toEqual([["POST", "/a/cover", { answer: "seen" }]]);
  expect(text()).not.toContain("Mia");
  await awayView();
  expect(document.querySelector('[aria-label="People you cover for"]')?.textContent).toContain("Mia");
  await press("I cannot cover for Mia");
  expect(writes.at(-1)).toEqual(["POST", "/a/cover", { answer: "cannot" }]);
  expect(document.querySelector('[aria-label="People you cover for"]')).toBeNull();
});

it("shows the team by workspace, opens a person from their row, and follows a change that says nothing but that there was one", async () => {
  kept = [entry("a", mia, 0, 4, byRavi), entry("b", sol, 1, 2)];
  await awayView();
  const names = () => [...document.querySelectorAll(".ta-who")].map((b) => b.textContent?.slice(-3));
  expect(names()).toEqual(["Mia", "Sol"]);
  const pick = document.querySelector<HTMLSelectElement>('select[aria-label="Workspace"]');
  await act(async () => { if (!pick) return; pick.value = "ws2"; pick.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(names()).toEqual(["Sol"]);
  expect(text()).toContain("Nobody is away today.");
  kept = [entry("b", sol, 0, 2)];
  await act(async () => { for (const f of fx.events) f({ action: "time_away.changed", account: "acct", orgId: "acct/org_1" }); await new Promise((r) => setTimeout(r, 300)); });
  await settle();
  expect(text()).toContain("Sol is away today.");
  await press(/^Sol, away/);
  expect(document.querySelector(".mini-sheet .ta-box")?.textContent).toMatch(/Away until/);
});

it("stands under the name in the list, on the sheet with who covers, and in a direct conversation", async () => {
  kept = [entry("a", mia, -1, 5, { ...byRavi, note: "Ask Ravi about the launch" }), entry("b", sol, 20, 25)];
  await show(h(People, {}));
  expect(document.querySelectorAll(".ta-tag")).toHaveLength(1);
  expect(document.querySelector(".ta-tag")?.textContent).toMatch(/^Away until/);
  const onOpen = vi.fn();
  await show(<PersonSheet person={mia} people={[mia, ravi, asha]} onOpen={onOpen} onClose={() => {}} onSaved={async () => {}} />);
  expect(document.querySelector(".ta-box")?.textContent).toMatch(/Away until .*Ravi covers.*Ask Ravi about the launch/);
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>(".ta-box button")].find((b) => b.textContent === "Ravi")?.click(); });
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(ravi);
  const onDm = vi.fn(), Talk = (p: { id: string; name: string }) => <AwayInTalk s={useSession()} {...p} onDm={onDm} />;
  await show(<Talk id="mia" name="Mia" />);
  expect(document.querySelector(".ta-talk")?.textContent).toMatch(/^Mia is away until .*\. Ravi covers\.$/);
  await press("Message Ravi");
  expect(onDm).toHaveBeenCalledExactlyOnceWith("ravi");
  // Three weeks ahead is no news in a conversation.
  await show(<Talk id="sol" name="Sol" />);
  expect(document.querySelector(".ta-talk")).toBeNull();
});

it("says it while a task is given, and turns the task to whoever covers in one press with what was typed", async () => {
  kept = [entry("a", mia, 2, 9, byRavi)];
  await show(<PersonSheet person={mia} people={[mia, ravi, asha]} onOpen={() => {}} onClose={() => {}} onSaved={async () => {}} />);
  await press("Give a task…");
  const dialog = () => document.querySelector(".mini-dialog");
  expect(dialog()?.textContent).toMatch(/Mia is away .* to .*\. Ravi covers\./);
  await type("Title", "Book the hall");
  await press("Give it to Ravi");
  expect(dialog()?.textContent).toContain("Give Ravi a task");
  expect(field("Title").value).toBe("Book the hall");
  await press("Give task");
  expect(fx.request).toHaveBeenCalledWith("acct", "POST", "/workspaces/ws1/tasks", expect.objectContaining({ title: "Book the hall", assignee: "user:ravi" }));
});

it("leads the reader from their own sheet, and is not there for a guest or on a portal without it", async () => {
  const own = () => show(<PersonSheet person={asha} people={[mia, asha]} onOpen={() => {}} onClose={() => {}} onSaved={async () => {}} />);
  await own();
  await press("Say when you are away");
  expect(fx.go).toHaveBeenCalledWith("people", { view: "away", add: "1" });
  act(() => render(null, root));
  kept = new MiniApiError("not_found", "no such route", 404); clearPortalGetCache();
  await own();
  expect(text()).not.toContain("Say when you are away");
  await awayView();
  // The link falls back to the list, and the tab is not offered.
  expect(document.querySelector("tbody")).not.toBeNull();
  expect(button("Time away")).toBeUndefined();
  act(() => render(null, root)); fx.request.mockClear();
  fx.role = "guest"; kept = [entry("a", mia, 0, 3)]; clearPortalGetCache();
  await awayView();
  await show(<HomeAway />);
  expect(fx.request.mock.calls.filter((c) => String(c[2]).includes("time-away"))).toEqual([]);
  expect(text()).not.toContain("Away");
});
