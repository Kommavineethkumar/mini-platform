// @vitest-environment happy-dom
// The line in an app that shares records: what it says for each state, that it survives an app redrawing its page, and that
// a page with no SDK reaches team rooms through the bridge its boot gives it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { barView, mountTeamBar, namesOf, newsRow } from "../src/teamBar";
import { pageHost, type PageBridge } from "../src/teamRecordsPage";
import type { TeamChange, TeamRecords, TeamState } from "../src/teamRecords";
import { personalScope, teamScope, tick } from "./harness";

const base: TeamState = { available: true, workspace: "Design", shared: false, using: "mine", undecided: false, readOnly: false, offline: false, removed: false, opening: false, canShare: true, canStop: false, canDelete: false, kept: false, unsent: 0, news: 0, here: [] };
function fakeTeam(first: Partial<TeamState> = {}, mine = 0) {
  let state: TeamState = { ...base, ...first };
  const subs = new Set<() => void>();
  const to = (next: Partial<TeamState>) => { state = { ...state, ...next }; for (const cb of subs) cb(); };
  const team = {
    state: () => state, onState: (cb: () => void) => { subs.add(cb); return () => subs.delete(cb); }, countMine: async () => mine, news: () => [], me: () => ({ id: "me", name: "Kim Park" }),
    share: vi.fn(async () => to({ shared: true, using: "team", sharedBy: "Me", canStop: true })), join: vi.fn(async () => to({ using: "team", undecided: false })),
    leave: vi.fn(async () => to({ using: "mine", undecided: false })), stop: vi.fn(async () => to({ shared: false, using: "mine" })), dismiss: vi.fn(() => to({ notice: undefined })),
  } as unknown as TeamRecords & Record<"share" | "join" | "leave" | "stop" | "dismiss", ReturnType<typeof vi.fn>>;
  return { team, to };
}
const says = (s: Partial<TeamState>, panel: Parameters<typeof barView>[1] = "none", mine = 0) => {
  const v = barView({ ...base, ...s }, panel, mine, fakeTeam().team);
  return v && { text: v.text, more: v.more, buttons: v.choices.map((c) => c.label) };
};
const bar = () => document.querySelector<HTMLElement>("[data-mini-team-bar]");
const press = async (label: string) => {
  const b = [...(bar()?.querySelectorAll("button") ?? [])].find((x) => x.textContent === label);
  if (!b) throw new Error(`no "${label}" in: ${bar()?.textContent}`);
  b.dispatchEvent(byHand()); await tick();
};
/** A click as a person makes it. In a browser no script can make one: `isTrusted` cannot be set there. */
const byHand = () => { const e = new MouseEvent("click", { bubbles: true, cancelable: true }); Object.defineProperty(e, "isTrusted", { value: true }); return e; };
let off: (() => void) | undefined;
afterEach(() => { off?.(); off = undefined; document.body.innerHTML = ""; document.head.innerHTML = ""; });

it("only a person can press it: the app's own script cannot share the records", async () => {
  const { team } = fakeTeam({ shared: true, undecided: true });
  off = mountTeamBar(team, document); await tick();
  bar()?.querySelector("button")?.click(); await tick();
  expect(team.join).not.toHaveBeenCalled();
  // Nor by putting its own in place of what the page listens with.
  const was = EventTarget.prototype.addEventListener, caught: unknown[] = [];
  EventTarget.prototype.addEventListener = function (this: EventTarget, ...a: Parameters<typeof was>) { caught.push(a[1]); return was.apply(this, a); };
  try { off?.(); off = mountTeamBar(team, document); await tick(); } finally { EventTarget.prototype.addEventListener = was; }
  expect(caught).toEqual([]);
  await press("Open the shared records");
  expect(team.join).toHaveBeenCalledOnce();
});

describe("opened from Mini's Share window", () => {
  it("opens on the question, and shares nothing before a person presses Share", async () => {
    const { team } = fakeTeam({}, 2);
    let ask = () => {};
    off = mountTeamBar(team, document, (cb) => { ask = cb; }); await tick();
    expect(bar()?.textContent).toContain("Only you can see these records");
    ask(); await tick();
    expect(bar()?.textContent).toContain("Share this app's records with Design?");
    expect(team.share).not.toHaveBeenCalled();
    await press("Share with my 2 records");
    expect(team.share).toHaveBeenCalledWith({ copy: true });
  });
  it("waits until sharing is possible, and asks nothing where the records are shared already or the person may not", async () => {
    const waiting = fakeTeam({ available: false });
    off = mountTeamBar(waiting.team, document, (cb) => cb()); await tick();
    expect(bar()).toBeNull();
    waiting.to({ available: true }); await tick();
    expect(bar()?.textContent).toContain("Share this app's records with Design?");
    for (const s of [{ shared: true, using: "team" as const, canStop: true }, { canShare: false }]) {
      off?.(); off = mountTeamBar(fakeTeam(s).team, document, (cb) => cb()); await tick();
      expect(bar()?.textContent ?? "").not.toContain("Share this app's records");
    }
  });
});

describe("what the line says", () => {
  it("is not there when there is nobody to share with, or nothing this person may do", () => {
    expect(says({ available: false })).toBeNull();
    expect(says({ canShare: false })).toBeNull();
  });
  it("says who can see the records before anything is shared, and what sharing does before it happens", () => {
    expect(says({})).toEqual({ text: "Only you can see these records", more: undefined, buttons: ["Share"] });
    expect(says({}, "share", 12)).toEqual({ text: "Share this app's records with Design?", more: "Everyone in the workspace can see and change them. Guests and viewers can only look.", buttons: ["Share with my 12 records", "Share without them", "Cancel"] });
    expect(says({ kept: true, canDelete: true }, "share")?.buttons).toContain("Delete the ones shared before");
    expect(says({ kept: true }, "share")?.buttons).not.toContain("Delete the ones shared before");
    expect(says({ kept: true }, "share")?.more).toContain("Records shared before come back too.");
  });
  it("offers to send lost changes again, and never lets them go without saying so", () => {
    const on = { shared: true, using: "team" as const, notice: "2 changes could not be saved.", unsent: 2 };
    expect(says(on)?.buttons).toEqual(["Send again", "Let them go", "Later"]);
    expect(says({ ...on, unsent: 0 })?.buttons).toEqual(["Got it"]);
    expect(says({ ...on, notice: undefined })).toMatchObject({ text: "Shared with Design", more: "2 changes are waiting on this device.", buttons: ["Send again", "Let them go", "Manage"] });
  });
  it("asks a teammate, and says their own records stay theirs", () => {
    expect(says({ shared: true, undecided: true, sharedBy: "Sam" }, "none", 1)).toEqual({ text: "Sam shares this app's records with Design.", more: "Your own 1 record stays on this device, and only you can see it.", buttons: ["Open the shared records", "Keep using mine"] });
  });
  it("leads whoever may change something to where a change to the app is suggested, and says why when that did not open", async () => {
    const on = { shared: true, using: "team" as const }, team = {} as never, state = fakeTeam(on).team.state();
    const labels = (s: Partial<TeamState>) => barView({ ...state, ...s }, "manage", 0, team, { suggest: async () => {} })?.choices.map((c) => c.label);
    expect(labels({})?.[0]).toBe("Suggest a change to this app…");
    for (const s of [{ readOnly: true }, { offline: true }]) expect(labels(s)).not.toContain("Suggest a change to this app…");
    const suggest = vi.fn(async () => { throw Error("Builder did not open. Try again."); });
    off = mountTeamBar(fakeTeam(on).team, document, undefined, { suggest }); await tick();
    await press("Manage"); await press("Suggest a change to this app…");
    expect(suggest).toHaveBeenCalledOnce();
    expect(bar()?.querySelector('[role="alert"]')?.textContent).toBe("Builder did not open. Try again.");
    suggest.mockResolvedValueOnce(undefined as never);
    await press("Suggest a change to this app…");
    expect(bar()?.textContent).toBe("Shared with DesignManage");
  });
  it("offers stopping and deleting only to those who may", () => {
    const on = { shared: true, using: "team" as const };
    expect(says(on)?.buttons).toEqual(["Manage"]);
    expect(says(on, "manage")?.buttons).toEqual(["Use only my own records", "Cancel"]);
    expect(says({ ...on, canStop: true }, "manage")?.buttons).toEqual(["Use only my own records", "Stop sharing for everyone", "Cancel"]);
    expect(says({ ...on, canStop: true }, "stop")?.buttons).toEqual(["Stop sharing", "Stop and keep a copy for me", "Cancel"]);
    expect(says({ ...on, canStop: true, canDelete: true }, "stop")?.buttons).toContain("Stop and delete them");
  });
  it("says when it is offline, read only, or access was taken away", () => {
    const on = { shared: true, using: "team" as const };
    expect(says({ ...on, offline: true })?.more).toMatch(/^You are offline/);
    expect(says({ ...on, readOnly: true })?.more).toBe("You can look but not change them.");
    expect(says({ removed: true, available: true })?.text).toBe("You can no longer see the records shared in Design.");
  });
});

describe("what teammates changed", () => {
  const on = { shared: true, using: "team" as const };
  const change = (over: Partial<TeamChange> = {}): TeamChange => ({ table: "deals", id: "a", by: "Asha", at: Date.now(), added: true, value: { name: "Acme" }, ...over });
  const words = { deals: { one: "deal", title: "name" }, ideas: { one: "idea", title: "text" } };
  it("is a word at rest, with who else has the app open", () => {
    expect(says({ ...on, news: 3, here: ["Asha"] })).toEqual({ text: "Shared with Design", more: "Asha has it open too.", buttons: ["3 new changes", "Manage"] });
    expect(says({ ...on, news: 1, here: ["Asha", "Ben"] })).toMatchObject({ more: "Asha and Ben have it open too.", buttons: ["1 new change", "Manage"] });
    expect(says({ ...on, here: ["Asha"], offline: true })?.more).toMatch(/^You are offline/);
    expect(namesOf(["A", "B", "C", "D"])).toBe("A, B and 2 others");
  });
  it("says each in the app's own words", () => {
    const row = (c: Partial<TeamChange>) => newsRow(change(c), words, Date.now()).text;
    expect(row({})).toBe("Asha added Acme");
    expect(row({ added: false, by: "" })).toBe("Someone changed Acme");
    expect(row({ value: {} })).toBe("Asha added a deal");
    expect(row({ table: "ideas", value: { text: "  \n " } })).toBe("Asha added an idea");
    expect(row({ table: "other" })).toBe("Asha added a record");
    expect(row({ value: { name: "x".repeat(99) } })).toHaveLength("Asha added ".length + 60);
  });
  it("says which fields are different now, in a person's words", () => {
    const w = { deals: { one: "deal", title: "name", fields: [["name", "text"], ["stage", "choice"], ["dueDate", "date"], ["paid", "yesno"], ["notes", "long"], ["customer", "link"], ["value", "number"]].map(([name = "", type = ""]) => ({ name, type })) } };
    const was = { name: "Acme", stage: "New", dueDate: "2027-01-04", paid: false, notes: "a", customer: "c1", value: 1 };
    const more = (now: object, over: Partial<TeamChange> = {}) => newsRow(change({ added: false, was, value: { ...was, ...now }, ...over }), w, Date.now()).more;
    expect(more({ stage: "Won" })).toBe("Stage: Won");
    expect(more({ dueDate: "2027-01-05" })).toBe(`Due date: ${new Date("2027-01-05T00:00").toLocaleString([], { day: "numeric", month: "short", year: "numeric" })}`);
    expect(more({ paid: true, notes: "b" })).toBe("Paid: yes, Notes");
    expect(more({ stage: "", customer: "c2", value: 1200, paid: true })).toBe("Stage: empty, Paid: yes and 2 more");
    expect(more({ name: "x".repeat(99) })).toHaveLength("Name: ".length + 40);
    // Nothing the person sees is different, it is new, or nothing is known of what it was.
    expect(more({ addedBy: "Ben" })).toBeUndefined();
    expect(more({ stage: "Won" }, { added: true })).toBeUndefined();
    expect(newsRow(change({ added: false }), w, 0).more).toBeUndefined();
  });
  it("puts first what someone gave this person, by name, and says so before the list is opened", async () => {
    const w = { tasks: { one: "task", title: "name", fields: [{ name: "name", type: "text" }, { name: "owner", type: "text" }, { name: "stage", type: "choice" }, { name: "helpers", type: "list" }] } };
    const c = (id: string, value: object, was?: object): TeamChange => change({ table: "tasks", id, added: !was, value: { name: id, ...value }, ...(was ? { was: { name: id, ...was } } : {}) });
    const row = (x: TeamChange) => newsRow(x, w, Date.now(), "Kim Park").more;
    expect(row(c("a", { owner: " kim  park" }))).toBe("Owner: you");
    expect(row(c("a", { owner: "Kim Park", stage: "Now" }, { owner: "Ben", stage: "Later" }))).toBe("Owner: you, Stage: Now");
    expect(row(c("a", { helpers: ["Ben", "Kim Park"] }, { helpers: ["Ben"] }))).toBe("Helpers: you too");
    // Theirs already, someone else's, a record that is called like them, or nothing known of what it was: that is not it.
    expect(row(c("a", { owner: "Kim Park", stage: "Now" }, { owner: "Kim Park", stage: "Later" }))).toBe("Stage: Now");
    expect(row(c("a", { owner: "Kim Parker" }))).toBeUndefined();
    expect(row(change({ table: "tasks", value: { name: "Kim Park" } }))).toBeUndefined();
    expect(row(change({ table: "tasks", added: false, value: { name: "a", owner: "Kim Park" } }))).toBeUndefined();
    const list = [c("Print", { stage: "Now" }, { stage: "Later" }), c("Call them", { owner: "Kim Park" }), c("Book it", {})];
    const { team, to } = fakeTeam({ ...on, news: 3 });
    Object.assign(team, { news: () => list });
    off = mountTeamBar(team, document, undefined, { words: w }); await tick();
    await press("3 new changes, 1 with your name");
    expect([...(bar()?.querySelectorAll("li .mt-what") ?? [])].map((x) => x.textContent)).toEqual(["Asha added Call themOwner: you", "Asha changed PrintStage: Now", "Asha added Book it"]);
    await press("Close");
    list.splice(0, 3, c("Call them", { owner: "Kim Park" })); to({ news: 1 }); await tick();
    expect(bar()?.textContent).toContain("1 new change, with your name");
  });
  it("offers to put back what someone removed, beside it, and keeps the rest on screen", async () => {
    const gone = change({ id: "g", by: "Ben", added: false, gone: true }), other = change({ id: "b", value: { name: "Beta" } });
    let rows = [gone, other];
    const { team, to } = fakeTeam({ ...on, news: 2 });
    const putBack = vi.fn(async () => { rows = [other]; to({ news: 1 }); });
    Object.assign(team, { news: () => rows, putBack });
    off = mountTeamBar(team, document, undefined, { words, open: vi.fn() }); await tick();
    await press("2 new changes");
    const first = () => bar()?.querySelector("li");
    expect(first()?.textContent).toContain("Ben removed Acme");
    // It is not there, so there is nothing to open.
    expect([...(first()?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label"))).toEqual(["Put it back: Ben removed Acme"]);
    first()?.querySelector("button")?.click(); await tick();
    expect(putBack).not.toHaveBeenCalled();
    await press("Put it back");
    expect(putBack).toHaveBeenCalledWith("deals", "g");
    expect(bar()?.textContent).toContain("Asha added Beta");
    expect(bar()?.textContent).not.toContain("Acme");
    // The keyboard stays in the line.
    expect(bar()?.contains(document.activeElement)).toBe(true);
    rows = [gone, change({ id: "p", by: "Lee", added: false, back: true, value: { name: "Cedar" } })];
    for (const why of [{ readOnly: true }, { readOnly: false, offline: true }]) {
      to({ news: 2, ...why }); await tick();
      expect(bar()?.textContent).toContain("Lee put back Cedar");
      expect(bar()?.textContent).not.toContain("Put it back");
    }
  });
  it("says why it could not be put back", async () => {
    const { team } = fakeTeam({ ...on, news: 1 });
    Object.assign(team, { news: () => [change({ added: false, gone: true })], putBack: async () => { throw new Error("There is no more room."); } });
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    await press("1 new change"); await press("Put it back");
    expect(bar()?.querySelector("[role=alert]")?.textContent).toBe("There is no more room.");
    expect(bar()?.textContent).toContain("Asha removed Acme");
  });
  it("says who added a record and who changed it since, and everyone who changed one", () => {
    const text = (o: Partial<TeamChange>) => newsRow(change(o), words, Date.now()).text;
    expect(text({ also: ["Lee"] })).toBe("Asha added Acme, Lee changed it");
    expect(text({ added: false, also: ["Lee", "Sam"] })).toBe("Asha, Lee and Sam changed Acme");
    expect(text({ added: false, back: true })).toBe("Asha put back Acme");
  });
  it("the keyboard stays where it was when a teammate comes or goes, and never lands on something that changes the records", async () => {
    const gone = change({ added: false, gone: true });
    const { team, to } = fakeTeam({ ...on, news: 1, canStop: true });
    let rows = [gone];
    Object.assign(team, { news: () => rows, putBack: vi.fn() });
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    const at = () => document.activeElement?.textContent, go = (label: string) => [...(bar()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label)?.focus();
    await press("Manage"); await press("Stop sharing for everyone");
    go("Cancel"); to({ here: ["Lee"] }); await tick();
    expect(at()).toBe("Cancel");
    await press("Cancel"); await press("1 new change");
    go("Close"); to({ here: [] }); await tick();
    expect(at()).toBe("Close");
    // The one it was on is gone from the list: not onto the next Put it back.
    go("Put it back"); rows = [change({ id: "x", added: false, gone: true })]; to({ here: ["Lee"] }); await tick();
    expect(at()).toBe("Close");
    // The button's words may change under it.
    await press("Close"); go("1 new change"); rows = [...rows, gone]; to({ news: 2 }); await tick();
    expect(at()).toBe("2 new changes");
  });
  it("lists them, opens one in the app, and is gone once read", async () => {
    const many = Array.from({ length: 10 }, (_, i) => change({ id: `r${i}`, value: { name: i ? `Deal ${i}` : "<b>Acme</b>" } }));
    const { team, to } = fakeTeam({ ...on, news: 10 });
    Object.assign(team, { news: () => many, readNews: vi.fn(async () => to({ news: 0 })) });
    const open = vi.fn();
    off = mountTeamBar(team, document, undefined, { words, open }); await tick();
    expect(bar()?.hasAttribute("data-open")).toBe(false);
    await press("10 new changes");
    expect(bar()?.hasAttribute("data-open")).toBe(true);
    expect(bar()?.querySelectorAll("li")).toHaveLength(9);
    expect(bar()?.querySelector("b")).toBeNull();
    await press("Show 2 more");
    expect(bar()?.querySelectorAll("li")).toHaveLength(10);
    expect(bar()?.textContent).not.toContain("more");
    await press("Asha added Deal 2");
    expect(open).toHaveBeenCalledWith("deals", "r2");
    await press("Got it");
    expect(team.readNews).toHaveBeenCalledOnce();
    expect(bar()?.querySelector("ul")).toBeNull();
    to({ news: 1 }); await tick();
    expect(bar()?.querySelector("ul")).toBeNull();
  });
});

describe("in the page", () => {
  it("nothing is shared by one press: the first press only asks", async () => {
    document.body.innerHTML = '<main class="page"><h1>Deals</h1></main>';
    const { team } = fakeTeam({}, 2);
    off = mountTeamBar(team, document); await tick();
    expect(document.querySelector(".page")?.firstElementChild).toBe(bar());
    await press("Share");
    expect(team.share).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe("Share with my 2 records");
    await press("Share without them");
    expect(team.share).toHaveBeenCalledWith({ copy: false });
    expect(bar()?.textContent).toContain("Shared with Design");
  });
  it("goes where the app says, and comes back when the app redraws its page", async () => {
    document.body.innerHTML = '<div id="root"><header data-mini-team></header></div>';
    off = mountTeamBar(fakeTeam().team, document); await tick();
    expect(document.querySelector("[data-mini-team]")?.contains(bar())).toBe(true);
    document.querySelector("#root")?.replaceChildren(Object.assign(document.createElement("header"), { id: "spot" }));
    document.querySelector("#spot")?.setAttribute("data-mini-team", ""); await tick(20);
    expect(document.querySelector("[data-mini-team]")?.contains(bar())).toBe(true);
    expect(document.querySelectorAll("[data-mini-team-bar]")).toHaveLength(1);
  });
  it("a step that fails says why and changes nothing", async () => {
    const { team } = fakeTeam();
    team.share.mockRejectedValueOnce(new Error("You are offline. Try again when you are connected."));
    off = mountTeamBar(team, document); await tick();
    await press("Share"); await press("Share with Design");
    expect(bar()?.querySelector("[role=alert]")?.textContent).toBe("You are offline. Try again when you are connected.");
    expect(bar()?.textContent).toContain("Share this app's records");
  });
  it("puts names in as text, never as markup", async () => {
    off = mountTeamBar(fakeTeam({ shared: true, undecided: true, sharedBy: "<img src=x onerror=alert(1)>" }).team, document); await tick();
    expect(bar()?.querySelector("img")).toBeNull();
  });
});

describe("the bridge", () => {
  function bridge(collab?: unknown) {
    const on = new Map<string, (m: Record<string, unknown>) => void>(), posts: { type: string; payload: Record<string, unknown> }[] = [];
    const b: PageBridge = {
      init: () => ({ context: { workspace: "ws_1", account: "acc_1", org: "org_1" } as never, appId: "acme.sales", collab }),
      on: (t, cb) => { on.set(t, cb); }, post: (type, payload) => { posts.push({ type, payload }); },
      raw: vi.fn(async () => ({ status: 404, data: { error: { code: "not_found", message: "Workspace not found.", detail: { a: 1 } } } })), cap: vi.fn(async () => ({ value: 7 })),
    };
    return { b, posts, send: (t: string, m: Record<string, unknown>) => on.get(t)?.(m) };
  }
  it("takes the scope Mini sent, and a scope it cannot read means nothing is shared", () => {
    expect(pageHost(bridge(teamScope("member", { project: false })).b).scope().kind).toBe("workspace");
    for (const bad of [undefined, { kind: "workspace" }, "x"]) expect(pageHost(bridge(bad).b).scope().kind).toBe("personal");
  });
  it("follows a new scope, passes on Mini's events, and keeps the Portal's own error", async () => {
    const { b, posts, send } = bridge(teamScope("member", { project: false })), h = pageHost(b);
    const scopes: string[] = [], events: string[] = [];
    h.onScope((s) => scopes.push(s.kind));
    h.hostEvent?.("portal.collab.ops", (e) => events.push(e.type));
    h.hostEvent?.("hello", (e) => events.push(e.type));
    expect(posts).toEqual([{ type: "events.sub", payload: { types: ["portal.collab.ops", "portal.collab.presence", "portal.resync", "events.lagged"] } }]);
    send("collab.scope", { scope: personalScope("ws_1") });
    send("host.event", { event: { type: "portal.collab.ops" } });
    send("host.event", { event: { type: "something.else" } });
    send("events.status", { connected: true });
    expect(scopes).toEqual(["personal"]);
    expect(events).toEqual(["portal.collab.ops", "hello"]);
    await expect(h.request?.("GET", "/api/v1/collab/workspace/ws_1/x")).rejects.toMatchObject({ status: 404, code: "not_found", detail: { a: 1 } });
    expect(await h.kv.get("a", "ws_1")).toBe(7);
  });
});
