// @vitest-environment happy-dom
// The line in an app that shares records: what it says for each state, that it survives an app redrawing its page, and that
// a page with no SDK reaches team rooms through the bridge its boot gives it.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeamLevel } from "../src/teamRoles";
import { alsoOn, barView, didWords, forMe, itemTitle, linksLine, mountTeamBar, namesOf, personOn, newsRow, saysMe, titleOfAll } from "../src/teamBar";
import { NO_LINKS } from "@mini/types/recordLinks";
import { pageHost, type PageBridge } from "../src/teamRecordsPage";
import type { TeamChange, TeamComment, TeamRecords, TeamState } from "../src/teamRecords";
import { personalScope, teamScope, tick } from "./harness";

const base: TeamState = { available: true, workspace: "Design", shared: false, using: "mine", undecided: false, readOnly: false, offline: false, removed: false, opening: false, canShare: true, canStop: false, canDelete: false, kept: false, unsent: 0, news: 0, here: [], talk: false, can: "manage", there: "edit", canSetRoles: false, barred: false, past: false };
function fakeTeam(first: Partial<TeamState> = {}, mine = 0) {
  let state: TeamState = { ...base, ...first };
  const subs = new Set<() => void>();
  const to = (next: Partial<TeamState>) => { state = { ...state, ...next }; for (const cb of subs) cb(); };
  const team = {
    state: () => state, onState: (cb: () => void) => { subs.add(cb); return () => subs.delete(cb); }, countMine: async () => mine, news: () => [], people: () => [], links: () => ({ task: null, approval: null }), approvals: () => [], abroad: () => false, written: () => null, me: () => ({ id: "me", name: "Kim Park" }), roles: () => null, may: () => !state.readOnly,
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

it("a Mini without the window for who can do what: the line says so, and stays open", async () => {
  const { team } = fakeTeam({ shared: true, using: "team", canStop: true, canSetRoles: true });
  let there = false;
  off = mountTeamBar(team, document, undefined, { roles: async () => { if (!there) throw new Error("Update Mini to choose who can do what."); } }); await tick();
  await press("Manage"); await press("Who can do what…");
  expect(bar()?.querySelector(".mt-error")?.textContent).toBe("Update Mini to choose who can do what.");
  there = true;
  await press("Who can do what…");
  expect(bar()?.querySelector(".mt-error")).toBeNull();
});

it("says who has a newer version of the app, and in Manage who is still on an older one", () => {
  const shared: TeamState = { ...base, shared: true, using: "team", canStop: true };
  const more = (version: string | undefined, others: (string | undefined)[], panel: Parameters<typeof barView>[1] = "none", s: Partial<TeamState> = {}) => {
    const names = ["Ben Ode", "Asha", "Lee"], { team } = fakeTeam();
    team.people = () => [{ id: "me", name: "Kim Park", version: "9.0.0" }, ...others.map((v, i) => ({ id: `p${i}`, name: names[i] ?? "", ...(v ? { version: v } : {}) }))];
    return barView({ ...shared, ...s }, panel, 0, team, version ? { version } : {})?.more ?? "";
  };
  expect(more("1.0.9", ["1.0.10"])).toBe("Ben Ode has a newer version of this app.");
  expect(more("1.0.9", ["1.0.10"], "none", { here: ["Ben Ode"] })).toBe("Ben Ode has it open too. Ben Ode has a newer version of this app.");
  // A maker often has the next one first: with more people, one alone is said in Manage only.
  expect(more("1.0.9", ["1.0.10", "1.0.9"])).toBe("");
  expect(more("1.0.9", ["1.0.10", "1.0.9"], "manage")).toContain("Ben Ode has a newer version of this app: 1.0.10, and you have 1.0.9. Look for it in Mini's Library, or ask Ben for it.");
  expect(more("1.0.9", ["1.0.10", "1.1.0", "1.0.9"])).toBe("Ben Ode and Asha have a newer version of this app.");
  expect(more("1.0.9", ["1.0.10", "1.1.0"], "manage")).toContain("1.1.0, and you have 1.0.9. Look for it in Mini's Library, or ask one of them for it.");
  expect(more("1.0.9", ["1.0.8", "1.0.9", "0.9.9"], "manage")).toContain("Ben Ode and Lee have an older version of this app than you.");
  expect(more("1.0.9", ["1.0.8", "1.0.8"])).toBe("");
  for (const [mine, theirs] of [[undefined, "1.0.8"], ["1.0.9", undefined], ["1.0.9", "1.0.9"]]) expect(more(mine, [theirs, theirs]) + more(mine, [theirs], "manage")).not.toContain("version");
});

it("names what a record belongs to in Mini's own places", () => {
  const words = { candidates: { one: "candidate", title: "name" }, talks: { one: "interview", title: "about", fields: [{ name: "candidate", type: "link", table: "candidates" }] } };
  const record = (table: string, id: string) => (table === "candidates" && id === "c1" ? { value: { name: "Sam Lee" } } : undefined);
  expect(itemTitle(record, "talks", { about: "selling", candidate: "c1" }, words)).toBe("Selling · Sam Lee");
  expect(itemTitle(record, "talks", { candidate: "gone" }, words)).toBe("An interview");
  expect(itemTitle(record, "candidates", { name: "Sam Lee" }, words)).toBe("Sam Lee");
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
    expect(says({ project: "Hiring" }, "share", 12)?.more).toContain("Everyone in the workspace, not only the people of Hiring, can see and change them.");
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
  it("says how far this person and everybody goes, where somebody said so", () => {
    const { team } = fakeTeam(), on = { ...base, shared: true, using: "team" as const, sharedBy: "Sam" }, owner = { id: "sam", name: "Sam" };
    const view = (s: Partial<TeamState>, panel: Parameters<typeof barView>[1], all: TeamLevel, people: Record<string, { can: TeamLevel; name: string }> = {}) => {
      const v = barView({ ...on, ...s }, panel, 0, { ...team, roles: () => ({ all, owner, people }) }, { roles: async () => {} });
      return `${v?.text} ${v?.more ?? ""} [${v?.choices.map((c) => c.label).join(", ")}]`;
    };
    expect(view({ can: "add" }, "none", "add")).toBe("Shared with Design You can add, and change what you added. [Manage]");
    expect(view({ can: "add" }, "manage", "add")).toContain("Everyone in Design can see these records. Sam shared them. You can add, and change what you added. Everyone here");
    expect(view({ can: "manage", canSetRoles: true }, "manage", "view")).toMatch(/Only the people chosen for it can change them\. .*\[Who can do what…, /);
    expect(view({}, "manage", "edit", { ben: { can: "none", name: "Ben" } })).toContain("Not everyone in Design can see these records.");
    expect(view({}, "manage", "none")).toContain("Only the people chosen for this app can see these records.");
    expect(view({}, "none", "none")).toContain("Shared with some people in Design");
    // Open in a project, it points to keeping them to its people, until that is done.
    const asks = { shared: false, using: "mine" as const, canShare: true, canSetRoles: true, project: "Hiring" };
    expect(view(asks, "share", "edit")).toContain("To keep them to Hiring, choose “Who can do what” first.");
    expect(view(asks, "share", "none")).toContain("Only the people you chose can see them. [");
    expect(view({ canSetRoles: true, offline: true }, "manage", "edit")).not.toContain("Who can do what…");
    // Said before anything is shared, by whoever is about to.
    expect(view({ shared: false, using: "mine", canShare: true, canSetRoles: true }, "share", "add")).toBe("Share this app's records with Design? Everyone in the workspace can see them, add more, and change what they added. Guests and viewers can only look. [Share with Design, Who can do what…, Cancel]");
    expect(view({ using: "mine", barred: true, can: "none" }, "none", "none")).toBe("Only you can see these records Sam shares records here with other people in Design. Ask them if you need to see those. []");
    // Asked to open the shared ones: what this person can do there.
    expect(view({ using: "mine", undecided: true, there: "add" }, "none", "none")).toContain("everyone who sees these records can see too");
    expect(view({ using: "mine", undecided: true, there: "view" }, "none", "add")).toContain("You don't see them yet. You can look at them but not change them.");
  });
  it("opens the comments while it has something to say, and says it there and again once they are closed", () => {
    const { team } = fakeTeam(), on = { table: "leads", id: "a" }, notice = "Someone else changed this first, so your change was not saved.";
    Object.assign(team, { records: () => [{ table: "leads", id: "a", value: { name: "Acme" }, at: 1 }], comments: () => [] });
    const view = (panel: "none" | "talk" | "talks", s: Partial<TeamState> = {}) => barView({ ...base, shared: true, using: "team", talk: true, notice, ...s }, panel, 0, team, { words: { leads: { one: "lead", many: "leads", title: "name" } } }, 0, 8, { on });
    expect(view("none")?.text).toBe(notice);
    expect(view("talk")).toMatchObject({ text: "Comments on Acme", more: notice, box: { kind: "say" } });
    expect(view("talks")).toMatchObject({ text: "Comments", more: notice });
    // Changes that wait for an answer come first everywhere.
    expect(view("talk", { unsent: 1 })?.choices.map((c) => c.label)).toEqual(["Send again", "Let them go", "Later"]);
  });
  it("leaves what the app writes down by itself out of the records to comment on, unless something was said about it", () => {
    const { team } = fakeTeam(), link = [{ name: "lead", type: "link", table: "leads" }], words = { leads: { one: "lead", title: "name" }, stageHistory: { one: "change", title: "what", fields: link }, meetings: { one: "meeting", title: "what", fields: link }, catalog: { one: "item", title: "what", fields: link }, log: { one: "entry", title: "what" } };
    const at = (table: string, id: string, what: string) => ({ table, id, value: { ...(table === "leads" ? { name: what } : { what, lead: "a" }) }, at: 1 }), said: Record<string, unknown>[] = [];
    Object.assign(team, { records: () => [at("leads", "a", "Acme"), at("stageHistory", "h", "Moved to Won"), at("meetings", "m", "First call"), at("catalog", "c", "Chair"), at("log", "l", "Water the plants")], comments: () => said });
    const rows = () => barView({ ...base, shared: true, using: "team", talk: true }, "talks", 0, team, { words }, 0, 8)?.rows?.map((r) => r.text);
    expect(rows()).toEqual(["Acme", "First call", "Chair", "Water the plants"]);
    said.push({ key: "c-1", table: "stageHistory", id: "h", text: "Who did this?", by: "Sam", byId: "u2", at: 2 });
    expect(rows()?.[0]).toBe("Moved to Won");
  });
  it("tells somebody who may only look that they can only look, before they open the records", () => {
    expect(says({ shared: true, undecided: true, sharedBy: "Sam" })?.more).toContain("with your name");
    expect(says({ shared: true, undecided: true, sharedBy: "Sam", canShare: false, there: "view" })?.more).toBe("You don't see them yet. You can look at them but not change them.");
  });
  it("counts again when the person adds a record while the question is open", async () => {
    const { team } = fakeTeam();
    let many = 1, mine = () => {};
    team.countMine = async () => many;
    off = mountTeamBar(team, document, undefined, { onMine: (cb) => { mine = cb; } }); await tick();
    await press("Share");
    expect(bar()?.textContent).toContain("Share with my 1 record");
    many = 2; mine(); await tick();
    expect(bar()?.textContent).toContain("Share with my 2 records");
  });
  it("goes on offering to bring what somebody has, also when they went back to their own and add to it there", async () => {
    const { team, to } = fakeTeam({ shared: true, using: "team", there: "edit" });
    let many = 0, mine = () => {};
    team.countMine = async () => many;
    off = mountTeamBar(team, document, undefined, { onMine: (cb) => { mine = cb; } }); await tick();
    to({ using: "mine" }); await tick();
    expect(bar()?.textContent).not.toContain("Open them with");
    vi.useFakeTimers();
    try { many = 2; mine(); mine(); await vi.advanceTimersByTimeAsync(1000); } finally { vi.useRealTimers(); }
    expect(bar()?.textContent).toContain("Open them with my 2 records");
    await press("Open them with my 2 records");
    expect(team.share).toHaveBeenCalledWith({ copy: true });
  });
  it("reads the person's own records only to say how many there are, not at each change a teammate makes", async () => {
    const { team, to } = fakeTeam({ shared: true, using: "team", canStop: true });
    const read = vi.fn(async () => 3);
    team.countMine = read;
    off = mountTeamBar(team, document); await tick();
    to({ news: 1 }); to({ news: 2 }); await tick();
    expect(bar()?.textContent).toContain("2 new changes");
    expect(read).not.toHaveBeenCalled();
    // Someone else shares them now, and this person is asked which to use.
    to({ using: "mine", undecided: true, sharedBy: "Sam", news: 0 }); await tick();
    expect(bar()?.textContent).toContain("Your own 3 records stay on this device");
  });
  it("asks a teammate, and says their own records stay theirs", () => {
    expect(says({ shared: true, undecided: true, sharedBy: "Sam" }, "none", 1)).toEqual({ text: "Sam shares this app's records with Design.", more: "Your own 1 record stays on this device, and only you can see it.", buttons: ["Open the shared records", "Open them with my 1 record", "Keep using mine"] });
  });
  it("somebody who began before they saw the question may take their records along, where they may add and are online", () => {
    const asked = { shared: true, undecided: true, sharedBy: "Sam", there: "add" as const };
    expect(says(asked, "none", 2)?.buttons).toEqual(["Open the shared records", "Open them with my 2 records", "Keep using mine"]);
    expect(says({ ...asked, undecided: false }, "none", 1)?.buttons).toEqual(["Open the shared records", "Open them with my 1 record"]);
    for (const no of [{ ...asked, there: "view" as const }, { ...asked, offline: true }]) expect(says(no, "none", 2)?.buttons).toEqual(["Open the shared records", "Keep using mine"]);
    expect(says(asked, "none", 0)?.buttons).toEqual(["Open the shared records", "Keep using mine"]);
  });
  it("leads everyone, those who may only look too, to where a problem or a change to the app is told, and says why when that did not open", async () => {
    const on = { shared: true, using: "team" as const }, team = fakeTeam(on).team, state = team.state();
    const labels = (s: Partial<TeamState>) => barView({ ...state, ...s }, "manage", 0, team, { suggest: async () => {} })?.choices.map((c) => c.label);
    expect(labels({})?.[0]).toBe("Report a problem or ask for a change…");
    expect(labels({ readOnly: true })?.[0]).toBe("Report a problem or ask for a change…");
    expect(labels({ offline: true })).not.toContain("Report a problem or ask for a change…");
    const suggest = vi.fn(async () => { throw Error("Builder did not open. Try again."); });
    off = mountTeamBar(fakeTeam(on).team, document, undefined, { suggest }); await tick();
    await press("Manage"); await press("Report a problem or ask for a change…");
    expect(suggest).toHaveBeenCalledOnce();
    expect(bar()?.querySelector('[role="alert"]')?.textContent).toBe("Builder did not open. Try again.");
    suggest.mockResolvedValueOnce(undefined as never);
    await press("Report a problem or ask for a change…");
    expect(bar()?.textContent).toBe("Shared with DesignManage");
  });
  it("has the history of the records where the Portal keeps one and the app can show it", async () => {
    const on = { shared: true, using: "team" as const, past: true }, history = vi.fn();
    expect(says(on)?.buttons).toEqual(["Manage"]);
    const { team } = fakeTeam({ ...on, news: 1 });
    off = mountTeamBar(team, document, undefined, { history }); await tick();
    expect([...(bar()?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toEqual(["1 new change", "History", "Manage"]);
    await press("History");
    expect(history).toHaveBeenCalledWith(undefined);
  });
  it("offers stopping and deleting only to those who may", () => {
    const on = { shared: true, using: "team" as const };
    expect(says(on)?.buttons).toEqual(["Manage"]);
    expect(says(on, "manage")?.buttons).toEqual(["Use only my own records", "Close"]);
    expect(says({ ...on, canStop: true }, "manage")?.buttons).toEqual(["Use only my own records", "Stop sharing for everyone", "Close"]);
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
    // Somebody's times come from another time zone, so whose they are here is said once.
    const { team } = fakeTeam();
    const more = (s: Partial<TeamState>) => barView({ ...base, ...s }, "none", 0, Object.assign(team, { abroad: () => true }))?.more;
    expect(more({ ...on, here: ["Asha"] })).toBe("Asha has it open too. Times are in your own time.");
    expect(more(on)).toBe("Times are in your own time.");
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
  it("says that one was archived or brought back, where nothing else about it is another", () => {
    const old = { "~:old": { at: 1, by: "Asha" } }, text = (was: object, now: object) => newsRow(change({ added: false, was: { name: "Acme", ...was }, value: { name: "Acme", ...now } }), words, Date.now()).text;
    expect([text({}, old), text(old, {}), text({}, {})].map((t) => t.replace(/^\S+ /, ""))).toEqual(["archived Acme", "brought back Acme", "changed Acme"]);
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
  it("says a record of another app by the name it stands there with", () => {
    const w = { deals: { one: "deal", title: "name", fields: [{ name: "name", type: "text" }, { name: "customer", type: "record" }] } }, was = { name: "Acme", customer: { ref: "a/b/1", name: "Cedar" } };
    const more = (customer: object | null) => newsRow(change({ added: false, was, value: { ...was, customer } }), w, Date.now()).more;
    expect([more({ ref: "a/b/2", name: "Birch" }), more({ ref: "", name: "" }), more(null)]).toEqual(["Customer: Birch", "Customer: empty", "Customer: empty"]);
  });
  it("says what a new record belongs to, by its name, where that is there", async () => {
    const w = { notes: { one: "note", title: "text", fields: [{ name: "text", type: "long" }, { name: "dealId", type: "link", table: "deals" }] }, deals: { one: "deal", title: "name" } };
    const note = change({ table: "notes", id: "n1", value: { text: "Called them", dealId: "d1" } });
    const { team } = fakeTeam({ ...on, news: 1, talk: true });
    let there = [{ table: "deals", id: "d1", value: { name: "Acme" }, at: 1 }];
    Object.assign(team, { news: () => [note], records: () => there, comments: () => [] });
    off = mountTeamBar(team, document, undefined, { words: w }); await tick();
    await press("1 new change");
    expect(bar()?.querySelector("li")?.textContent).toContain("Asha added Called them");
    expect(bar()?.querySelector("li")?.textContent).toMatch(/Deal( id)?: Acme/);
    // Choosing what to comment on, a note is told by what it belongs to as well.
    await press("Close"); there = [...there, { table: "notes", id: "n1", value: note.value, at: 2 }] as typeof there;
    await press("Comment");
    expect([...(bar()?.querySelectorAll("li") ?? [])].map((x) => x.textContent)).toEqual([expect.stringMatching(/^Called them.*Deal( id)?: Acme/), expect.stringMatching(/^Acme$/)]);
    // Gone since: nothing is said rather than its id.
    await press("Close"); there = [];
    await press("1 new change");
    expect(bar()?.querySelector("li")?.textContent).not.toMatch(/Deal|d1/);
  });
  it("the buttons keep their place when a teammate comes or goes, and it says when the person opened something in it", async () => {
    const { team, to } = fakeTeam({ ...on, canStop: true });
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    const more = () => bar()?.querySelector(".mt-more");
    expect(more()?.textContent).toBe("");
    to({ here: ["Lee"] }); await tick();
    expect(more()?.textContent).toContain("Lee");
    expect(bar()?.hasAttribute("data-open")).toBe(false);
    await press("Manage");
    expect(bar()?.getAttribute("data-open")).toBeTruthy();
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
  it("says a whole spreadsheet in one line, and puts all of it back at once when someone removed it", async () => {
    const w = { ...words, deals: { one: "deal", many: "deals", title: "name" }, firms: { one: "firm", many: "firms", title: "name" } };
    const came = (i: string, more = {}) => ({ broughtIn: { i, t: 1, ...more } });
    const lead = (k: number, over: Partial<TeamChange> = {}, i = "x") => change({ id: `${i}${k}`, value: { name: `Lead ${k}`, ...came(i) }, ...over });
    const had = { name: "Old", value: 1 };
    let news: TeamChange[] = [
      ...[1, 2, 3, 4, 5].map((k) => lead(k)), change({ table: "firms", id: "f", value: { name: "Harbor", ...came("x") } }),
      change({ id: "old", added: false, was: had, value: { ...had, value: 2, ...came("x", { w: { value: [1, "s"] } }) } }),
      // Another person's, one alone, and one that somebody else went on with: each its own line.
      lead(6, { by: "Ben" }), lead(7, { also: ["Ben"] }), change({ id: "own" }),
    ];
    const { team, to } = fakeTeam({ ...on, news: news.length });
    const putAllBack = vi.fn(async () => { news = []; to({ news: 0 }); });
    Object.assign(team, { news: () => news, putAllBack });
    off = mountTeamBar(team, document, undefined, { words: w, open: vi.fn() }); await tick();
    await press("4 new changes");
    const lines = () => [...(bar()?.querySelectorAll("li") ?? [])].map((l) => l.textContent ?? "");
    expect(lines()).toHaveLength(4);
    expect(lines()[0]).toContain("Asha brought in 5 deals and 1 firm from a spreadsheet and updated 1 deal");
    expect(lines()[0]).toContain("Lead 1, Lead 2, Lead 3 and 3 more");
    expect(lines().slice(1).join()).toMatch(/Ben added Lead 6.*Asha added Lead 7, Ben changed it.*Asha added Acme/);
    news = [...[1, 2].map((k) => lead(k, { added: false, gone: true })), change({ id: "old", added: false, was: { ...had, ...came("x", { w: {} }) }, value: had })];
    to({ news: 3 }); await tick();
    expect(lines()).toEqual([expect.stringContaining("Asha removed 2 deals that came from a spreadsheet and put 1 deal back as it was")]);
    await press("Put them back");
    expect(putAllBack).toHaveBeenCalledWith("deals", ["x1", "x2"]);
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

describe("comments on a record", () => {
  const words = { deals: { one: "deal", title: "name" } };
  const on: Partial<TeamState> = { shared: true, using: "team", talk: true };
  type Said = TeamComment;
  function talkTeam(first: Partial<TeamState> = {}, said: Said[] = []) {
    const f = fakeTeam({ ...on, ...first }), records = [{ table: "deals", id: "a", value: { name: "Acme" }, at: 1 }, { table: "deals", id: "b", value: { name: "Beta" }, at: 3 }, { table: "deals", id: "c", value: { name: "Acorn" }, at: 2 }];
    const comment = vi.fn(async (table: string, id: string, text: string, re?: string) => { said.push({ key: `k${said.length}`, table, id, by: "Kim Park", who: "me", mine: true, text, at: Date.now(), ...(re ? { re } : {}) }); f.to({}); });
    const recomment = vi.fn(async (key: string, text: string) => { const c = said.find((x) => x.key === key); if (c) { c.text = text; c.changed = true; } f.to({}); });
    const settle = vi.fn(async (key: string, done: boolean) => { for (const c of said) if (c.key === key || c.re === key) { if (done) c.done = { by: "Kim Park", mine: true }; else delete c.done; } f.to({}); });
    const uncomment = vi.fn(async (key: string) => { said.splice(said.findIndex((c) => c.key === key), 1); f.to({}); });
    Object.assign(f.team, { comments: (t?: string, id?: string) => said.filter((c) => t === undefined || (c.table === t && c.id === id)), comment, uncomment, recomment, settle, records: () => records, people: () => [{ id: "me", name: "Kim Park" }, { id: "b", name: "Ben Ode" }] });
    return { ...f, comment, uncomment, recomment, settle, records, said };
  }
  // A comment reads as its words and whose they are, whatever else stands around them.
  const rows = () => [...(bar()?.querySelectorAll("li .mt-what") ?? [])].map((x) => (x.closest(".mt-c") ? [x.querySelector(".mt-say"), x.querySelector(".mt-field")] : [...x.children]).map((c) => c?.textContent).join(" | "));
  const acts = () => [...(bar()?.querySelectorAll(".mt-act") ?? [])].map((b) => b.getAttribute("aria-label"));
  const box = () => { const b = bar()?.querySelector<HTMLTextAreaElement>(".mt-box"); if (!b) throw new Error("no box"); return b; };
  const type = async (text: string) => { box().value = text; box().dispatchEvent(new Event("input", { bubbles: true })); await tick(); };
  const key = async (k: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }); Object.defineProperty(e, "isTrusted", { value: true }); box().dispatchEvent(e); await tick(); };
  const ben = (text: string, over: Partial<Said> = {}): Said => ({ key: `b-${text}`, table: "deals", id: "a", by: "Ben", who: "b", mine: false, text, at: Date.now(), ...over });

  it("from the line to a record found by name, and a comment on it", async () => {
    const { team, comment } = talkTeam(), did = vi.fn();
    off = mountTeamBar(team, document, undefined, { words, did }); await tick();
    await press("Comment");
    expect(document.activeElement).toBe(box());
    expect(rows()).toEqual(["Beta", "Acorn", "Acme"]);
    await type("ac");
    expect(rows()).toEqual(["Acorn", "Acme"]);
    expect(document.activeElement).toBe(box());
    await type("zz");
    expect(bar()?.textContent).toContain("Nothing here has that in its name.");
    await type("acme"); await press("Acme");
    expect(bar()?.textContent).toContain("Comments on Acme");
    expect(bar()?.textContent).toContain("Type @ to name someone, and it stands first for them.");
    expect(document.activeElement).toBe(box());
    await press("Comment");
    expect(bar()?.querySelector("[role=alert]")).toBeNull();
    expect(comment).toHaveBeenLastCalledWith("deals", "a", "");
    comment.mockRejectedValueOnce(new Error("Write your comment first."));
    await press("Comment");
    expect(bar()?.querySelector("[role=alert]")?.textContent).toBe("Write your comment first.");
    await type("C");
    expect(bar()?.querySelector("[role=alert]")).toBeNull();
    await type("Call them"); await key("Enter", { ctrlKey: true });
    expect(comment).toHaveBeenLastCalledWith("deals", "a", "Call them");
    expect(did).toHaveBeenLastCalledWith("commented on", "deals");
    expect(box().value).toBe("");
    expect(document.activeElement).toBe(box());
    expect(rows().at(-1)).toBe("Call them | You");
    await key("Escape");
    expect(rows()[0]).toBe("Acme | You: Call them");
    await press("Close");
    expect(bar()?.textContent).toContain("2 comments");
  });

  it("a teammate's news leaves what is being written alone, and so does closing it", async () => {
    const { team, to, said } = talkTeam({}, [ben("Who calls them?")]);
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    await press("1 comment"); await press("Acme"); await type("I think");
    const was = box();
    said.push(ben("Anyone?")); to({ here: ["Ben"] }); await tick();
    expect(box()).toBe(was);
    expect(document.activeElement).toBe(was);
    expect(rows()).toEqual(["Who calls them? | Ben", "Anyone? | Ben"]);
    await press("Back"); await press("Close"); await press("2 comments"); await press("Acme");
    expect(box().value).toBe("I think");
  });

  it("the app's page leads to those on one record, and the person goes on where they were", async () => {
    const { team } = talkTeam({}, [ben("Who calls them?")]);
    const own = document.createElement("button"); document.body.append(own); own.focus();
    let talk: ((table: string, id: string) => void) | undefined;
    off = mountTeamBar(team, document, undefined, { words, onTalk: (cb) => { talk = cb; } }); await tick();
    talk?.("deals", "a"); await tick();
    expect(rows()).toEqual(["Who calls them? | Ben"]);
    expect(document.activeElement).toBe(box());
    await press("Close"); await tick();
    expect(document.activeElement).toBe(own);
    // Without a press the app cannot open them.
    Object.defineProperty(navigator, "userActivation", { value: { isActive: false }, configurable: true });
    try { talk?.("deals", "a"); await tick(); expect(document.activeElement).toBe(own); } finally { Reflect.deleteProperty(navigator, "userActivation"); }
    // From the line's own list, the way back is that list.
    await press("1 comment"); await press("Acme"); await press("Back");
    expect(bar()?.textContent).toContain("Acme");
  });

  describe("go along with the record the app has open", () => {
    type On = { table: string; id: string };
    const at = (id: string): On => ({ table: "deals", id });
    async function open(said: Said[] = []) {
      const f = talkTeam({}, said);
      let talk: ((table: string, id: string) => void) | undefined, turn: ((on: On | null, by: "page" | "sheet") => void) | undefined, sent: ((to: { table: string; record: string }) => void) | undefined;
      const show = vi.fn();
      off = mountTeamBar(f.team, document, undefined, { words, open: show, onTalk: (cb) => { talk = cb; }, onOpened: (cb) => { turn = cb; }, onSent: (cb) => { sent = cb; } }); await tick();
      return { ...f, show, talk: async (id: string) => { talk?.("deals", id); await tick(); }, page: async (id: string | null) => { turn?.(id ? at(id) : null, "page"); await tick(); }, sheet: async (id: string | null) => { turn?.(id ? at(id) : null, "sheet"); await tick(); }, sent: async (id: string) => { sent?.({ table: "deals", record: id }); await tick(); } };
    }
    /** The person goes on in the app. */
    const inApp = () => { const b = document.createElement("button"); document.body.append(b); b.focus(); return b; };
    const buttons = () => [...(bar()?.querySelectorAll("button") ?? [])].map((b) => b.textContent);
    const about = () => /Comments on (Acme|Beta|Acorn)/.exec(bar()?.textContent ?? "")?.[1] ?? null;

    it("another record's page, and closed with the last one", async () => {
      const p = await open([ben("Who calls them?")]);
      await p.page("a"); expect(about()).toBeNull();
      await p.talk("a"); expect(about()).toBe("Acme");
      await type("I will"); inApp();
      await p.page("b");
      expect([about(), box().value, rows()]).toEqual(["Beta", "", []]);
      // An app says it again each time it draws; what was begun is there again with its record.
      await p.page("b"); await p.page("a");
      expect([about(), box().value]).toEqual(["Acme", "I will"]);
      await p.page(null);
      expect(about()).toBeNull();
      expect(bar()?.querySelector(".mt-box")).toBeNull();
      await p.page("b"); expect(about()).toBeNull();
    });

    it("an app that puts one record's page in place of another's does not close them in between", async () => {
      const p = await open();
      await p.page("a"); await p.talk("a"); inApp();
      void p.page(null); await p.page("b");
      expect(about()).toBe("Beta");
    });

    it("one chosen from the line's own list stays until the app opens another, and the way back is still that list", async () => {
      const p = await open([ben("Who calls them?")]);
      await p.page("b");
      await press("1 comment"); await press("Acme"); inApp();
      await p.page("b"); expect(about()).toBe("Acme");
      // Another record's page is open: there is a way to this one. With its own page open there is nothing to open.
      expect(buttons()).toContain("Open Acme");
      await p.page("a"); expect(about()).toBe("Acme"); expect(buttons()).not.toContain("Open Acme");
      await p.page("c"); expect(about()).toBe("Acorn");
      await press("Back"); expect(rows()[0]).toContain("Acme");
    });

    it("Mini's window makes way for them, and its end does not close them", async () => {
      const p = await open();
      await p.page("b"); await p.sheet("a");
      // The window closes and the comments open in one press.
      void p.sheet(null); await p.talk("a");
      expect(about()).toBe("Acme");
      inApp(); await p.page("b"); expect(about()).toBe("Acme");
      await p.sheet("c"); expect(about()).toBe("Acorn");
      await p.sheet(null); expect(about()).toBe("Beta");
      await p.page(null); expect(about()).toBeNull();
      await p.sheet("a"); void p.sheet(null); await p.talk("a"); inApp();
      await p.sheet("c"); await p.sheet(null); expect(about()).toBe("Acorn");
    });

    it("not under the hands of somebody who writes: with their next press in the app", async () => {
      const p = await open();
      await p.page("a"); await p.talk("a"); await type("I think");
      await p.page("b");
      expect([about(), box().value]).toEqual(["Acme", "I think"]);
      const b = inApp(); expect(about()).toBe("Acme");
      b.click(); await tick();
      expect([about(), box().value]).toEqual(["Beta", ""]);
      // What they send meanwhile is about the record they wrote it for, and then the comments go along.
      await p.talk("a"); expect(box().value).toBe("I think");
      await p.page("c"); await press("Comment");
      expect(p.comment).toHaveBeenLastCalledWith("deals", "a", "I think");
      expect(about()).toBe("Acorn");
    });

    it("an answer that was begun is an answer again when its record comes back", async () => {
      const p = await open([ben("Who calls them?")]);
      await p.page("a"); await p.talk("a"); await press("Reply"); await type("Me"); inApp();
      await p.page("b"); await p.page("a");
      expect([box().value, box().getAttribute("placeholder")]).toEqual(["Me", "Write a reply"]);
    });

    it("a record that somebody sent has its own comments at once, also in an app that does not say what it shows", async () => {
      const p = await open([ben("Who calls them?"), ben("And them?", { id: "b" })]);
      await p.page("a"); await p.talk("a"); await type("I think");
      await p.sent("b");
      expect(p.show).toHaveBeenCalledWith("deals", "b");
      expect([about(), rows()]).toEqual(["Beta", ["And them? | Ben"]]);
      await p.sent("a"); expect(box().value).toBe("I think");
    });

    it("a record that somebody took away is said, and a private one has none", async () => {
      const p = await open();
      await p.page("a"); await p.talk("a"); inApp();
      p.records.splice(0, 1); p.to({}); await p.page(null);
      expect(bar()?.textContent).toContain("Someone removed this record.");
      await p.page("b"); expect(about()).toBe("Beta");
      await p.page("own"); expect(about()).toBeNull();
    });
  });

  it("tells Mini which record's comments are open, and hands it to a teammate where that is possible", async () => {
    const { team } = talkTeam({ here: ["Lee"] }, [ben("Who calls them?")]), hand = vi.fn(), shows: unknown[] = [];
    let may = false, handed: ((on: { table: string; id: string }) => void) | undefined;
    off = mountTeamBar(team, document, undefined, { words, onShow: (on) => { if (JSON.stringify(shows.at(-1)) !== JSON.stringify(on)) shows.push(on); }, can: () => may, hand, onHand: (cb) => { handed = cb; } }); await tick();
    await press("1 comment");
    expect(shows).toEqual([null]);
    await press("Acme");
    expect(shows.at(-1)).toEqual({ table: "deals", id: "a" });
    expect(bar()?.textContent).not.toContain("Hand to a teammate");
    may = true;
    // Naming someone who is not in the app without an "@": they hear of it here, and at once when the record is handed to them.
    await type("Ben Ode, can you?"); await press("Comment");
    expect(bar()?.textContent).toContain("Ben will see this in the app. Hand it to them, and it is in their inbox too.");
    await press("Hand to a teammate…");
    expect(hand).toHaveBeenCalledWith({ table: "deals", id: "a" }, { id: "b", name: "Ben Ode" });
    // Handed over: it is not suggested again. Naming them in another comment does.
    handed?.({ table: "deals", id: "b" }); expect(bar()?.textContent).toContain("Hand it to them");
    handed?.({ table: "deals", id: "a" }); expect(bar()?.textContent).not.toContain("Hand it to them");
    await type("Ben Ode, and this?"); await press("Comment");
    expect(bar()?.textContent).toContain("Hand it to them");
    // Named in an earlier one, or here now: the usual words.
    await type("Thanks"); await press("Comment");
    expect(bar()?.textContent).not.toContain("Hand it to them");
    // With one it is in their inbox already, and nothing has to be handed over for that.
    await type("@Ben can you?"); await press("Comment");
    expect(bar()?.textContent).toContain("Ben has this in the inbox too. An answer there stands here as well.");
    expect(bar()?.textContent).not.toContain("Hand it to them");
    await press("Back");
    expect(shows.at(-1)).toBeNull();
  });

  it("leads to the reminders of a record that has a date, also for someone who may only look, and not of one that is done", async () => {
    const dated = { deals: { one: "deal", title: "name", fields: [{ name: "name", type: "text" }, { name: "due", type: "date" }, { name: "status", type: "choice" }] } };
    const { team, to } = talkTeam({}, [ben("Who calls them?")]), ask = vi.fn(), buttons = () => [...(bar()?.querySelectorAll("button") ?? [])].map((b) => b.textContent);
    let value: Record<string, unknown> = { name: "Acme" };
    Object.assign(team, { records: () => [{ table: "deals", id: "a", value, at: 1 }] });
    off = mountTeamBar(team, document, undefined, { words: dated, can: () => false, hand: () => {}, ask }); await tick();
    await press("1 comment"); await press("Acme");
    expect(buttons()).not.toContain("Reminders…");
    value = { name: "Acme", due: "2026-12-31" }; to({ here: ["Ben"] }); await tick();
    await press("Reminders…"); expect(ask).toHaveBeenLastCalledWith({ table: "deals", id: "a" }, "remind");
    value = { name: "Acme", due: "2026-12-31", status: "Done" }; to({ here: [] }); await tick();
    expect(buttons()).not.toContain("Reminders…");
  });

  it("says how its task stands and who approved it, and leads to the Board and to asking for approval", async () => {
    const { team, to } = talkTeam({}, [ben("Who calls them?")]), ask = vi.fn(), buttons = () => [...(bar()?.querySelectorAll("button") ?? [])].map((b) => b.textContent);
    let now: ReturnType<typeof team.links> = NO_LINKS, may = true;
    Object.assign(team, { links: () => now });
    off = mountTeamBar(team, document, undefined, { words, can: () => may, hand: () => {}, ask }); await tick();
    await press("1 comment"); await press("Acme");
    expect(buttons()).toEqual(expect.arrayContaining(["Add to the Board", "Ask for approval…"]));
    await press("Add to the Board"); expect(ask).toHaveBeenLastCalledWith({ table: "deals", id: "a" }, "board");
    await press("Ask for approval…"); expect(ask).toHaveBeenLastCalledWith({ table: "deals", id: "a" }, "approve");
    now = { task: { task: "t1", title: "Call Acme", column: "In progress", done: false, who: "Ben Ode" }, approval: { state: "asked", by: "Kim", to: ["Priya Rao"] } }; to({ here: ["Ben"] }); await tick();
    expect(bar()?.textContent).toContain("On the Board: In progress, with Ben. Waiting for approval from Priya.");
    expect(buttons()).toContain("Open its task"); expect(buttons()).not.toContain("Ask for approval…");
    // Someone who may only look still gets to the task.
    may = false; to({ here: [] }); await tick();
    expect(buttons()).toContain("Open its task");
    // Whoever asked wrote the last comment more often than not: how it stands is said to them as well.
    may = true; now = { task: null, approval: { state: "changes", by: "Priya Rao" } };
    await type("@Ben can you?"); await press("Comment");
    expect(bar()?.textContent).toContain("Priya asked for changes. Ben has this in the inbox too.");
    expect(linksLine({ task: null, approval: { state: "changes", by: "Priya Rao", note: "Add a price!" } })).toBe("Priya asked for changes: Add a price!");
    expect(linksLine({ task: null, approval: { state: "approved", by: "" } })).toBe("Someone approved it.");
  });

  describe("asked for approval", () => {
    const me = { id: "me", name: "Kim Park" }, b = { id: "b", name: "Ben Ode" }, buttons = () => [...(bar()?.querySelectorAll("button") ?? [])].map((x) => x.textContent);
    const asked = (over: object = {}) => ({ state: "asked" as const, by: "Ben Ode", from: "b", ask: "m1", note: "Is the price right?", people: [{ id: "p", name: "Priya Rao", said: "good" as const, at: Date.now(), mark: "old" }, me], ...over });
    async function show(a: ReturnType<typeof asked>, state: Partial<TeamState> = {}) {
      const f = talkTeam(state, [ben("See the last line")]), ask = vi.fn(), now = { a };
      Object.assign(f.team, { links: (_: string, id: string) => (id === "a" ? { task: null, approval: now.a } : NO_LINKS), approvals: () => [{ table: "deals", id: "a", value: { name: "Acme" }, approval: now.a, at: Date.now() }] });
      off = mountTeamBar(f.team, document, undefined, { words, can: () => !state.readOnly, hand: () => {}, ask }); await tick();
      return { ...f, ask, now };
    }
    it("the line says that something waits for this person, and answering goes to Mini's own window", async () => {
      const { ask } = await show(asked());
      await press("1 to approve");
      expect(rows()).toEqual(["Acme | Ben asked for approval: Is the price right?"]);
      expect(acts()).toEqual(["Answer…: Acme"]);
      await press("Answer…"); expect(ask).toHaveBeenLastCalledWith({ table: "deals", id: "a" }, "answer");
    });
    it("says nothing of a record that was archived meanwhile", async () => {
      const f = talkTeam({}, []);
      Object.assign(f.team, { approvals: () => [{ table: "deals", id: "a", value: { name: "Acme", "~:old": { at: 1, by: "Ben" } }, approval: asked(), at: Date.now() }] });
      off = mountTeamBar(f.team, document, undefined, { words, can: () => true, hand: () => {}, ask: vi.fn() }); await tick();
      expect(bar()?.textContent).not.toContain("to approve");
    });
    it("beside the record each says for themselves, above the comments", async () => {
      const { ask, now, to } = await show(asked());
      await press("1 comment"); await press("Acme");
      expect(bar()?.textContent).toContain("Ben asked for approval: Is the price right?");
      expect(rows()).toEqual(["Priya approved it | It was changed since.", "It waits for your answer", expect.stringContaining("See the last line")]);
      expect(buttons()).not.toContain("Ask for approval…");
      await press("Answer…"); expect(ask).toHaveBeenLastCalledWith({ table: "deals", id: "a" }, "answer");
      // Everybody said something: whoever asks again asks for another one.
      now.a = asked({ state: "changes", people: [{ ...b, said: "changes", note: "Too high" }] }) as never; to({}); await tick();
      expect(rows()[0]).toBe("Ben asked for changes | Too high");
      await press("Ask for approval again…"); expect(ask).toHaveBeenLastCalledWith({ table: "deals", id: "a" }, "approve");
    });
    it("whoever asked sees who has not answered and can remind them", async () => {
      const { ask } = await show(asked({ from: "me", people: [{ ...b, said: "good" }, { id: "p", name: "Priya Rao" }] }));
      await press("1 approval open");
      expect(rows()).toEqual(["Acme | Ben approved it. Priya has not answered yet."]); expect(acts()).toEqual([]);
      await press("Acme"); expect(bar()?.textContent).toContain("You asked for approval");
      await press("Remind who was asked…"); expect(ask).toHaveBeenLastCalledWith({ table: "deals", id: "a" }, "answer");
    });
    it("a teammate it does not concern gets no button for it, and offline there is nothing to press", async () => {
      await show(asked({ people: [b] })); expect(buttons().filter((x) => /approv/.test(x ?? ""))).toEqual([]);
      off?.(); await show(asked(), { offline: true }); await press("1 to approve"); expect(acts()).toEqual([]); expect(bar()?.textContent).toContain("You are offline. You can answer when you are back.");
    });
    it("whoever may only look at the records can answer what they were asked, and ask nobody", async () => {
      const { ask } = await show(asked(), { readOnly: true }); await press("1 to approve"); expect(acts()).toEqual(["Answer…: Acme"]);
      await press("Acme"); expect(buttons().filter((x) => /Answer|approval/.test(x ?? ""))).toEqual(["Answer…"]);
      await press("Answer…"); expect(ask).toHaveBeenLastCalledWith({ table: "deals", id: "a" }, "answer");
    });
    it("what an older Mini wrote down stays in the line", async () => {
      await show({ state: "asked", by: "Ben Ode", to: ["Priya Rao"] } as never);
      await press("1 comment"); await press("Acme");
      expect(bar()?.textContent).toContain("Waiting for approval from Priya."); expect(rows()).toHaveLength(1);
    });
  });

  describe("a teammate's name put on a record", () => {
    const owned = { deals: { one: "deal", title: "name", fields: [{ name: "name", type: "text" }, { name: "owner", type: "text" }, { name: "team", type: "tags" }] }, moves: { one: "move", title: "what", fields: [{ name: "what", type: "text" }, { name: "to", type: "text" }, { name: "deal", type: "link", table: "deals" }] } }, at = { table: "deals", id: "a" };
    async function put(first: Partial<TeamState>, was: Record<string, unknown> | undefined, now: Record<string, unknown>, more: { id: string; name: string }[] = []) {
      const f = talkTeam(first), hand = vi.fn(), all = [...f.team.people(), ...more];
      f.records[0] = { ...at, value: { name: "Acme", ...now }, at: 4 } as never;
      Object.assign(f.team, { people: () => all });
      let kept: ((on: typeof at, was: Record<string, unknown> | undefined, now: Record<string, unknown>) => void) | undefined, handed: ((on: typeof at) => void) | undefined;
      off = mountTeamBar(f.team, document, undefined, { words: owned, can: () => !f.team.state().readOnly, hand, onKept: (cb) => { kept = cb; }, onHand: (cb) => { handed = cb; } }); await tick();
      kept?.(at, was && { name: "Acme", ...was }, { name: "Acme", ...now }); await tick();
      return { ...f, hand, keep: (...a: Parameters<NonNullable<typeof kept>>) => kept?.(...a), handed: (on: typeof at) => handed?.(on), buttons: () => [...(bar()?.querySelectorAll("button") ?? [])].map((b) => b.textContent) };
    }
    it("is offered to be handed to them, with one press, and stays a line", async () => {
      const f = await put({}, { owner: "" }, { owner: "Ben Ode" });
      expect(bar()?.querySelector("[role=status]")?.textContent).toBe("You put Ben's name on Acme.");
      expect(f.buttons()).toEqual(["Hand it to Ben…", "Not now"]);
      expect(bar()?.hasAttribute("data-open")).toBe(false);
      await press("Hand it to Ben…");
      expect(f.hand).toHaveBeenCalledWith(at, { id: "b", name: "Ben Ode" }, undefined);
      expect(bar()?.textContent).toContain("Shared with");
    });
    it("goes away with Not now, when the name is gone again, and when they open the app", async () => {
      const f = await put({}, undefined, { owner: "ben ode" });
      await press("Not now");
      expect(bar()?.textContent).toContain("Shared with");
      off?.(); const g = await put({}, undefined, { owner: "Ben Ode" });
      g.to({ here: ["Ben Ode"] }); await tick(); expect(bar()?.textContent).not.toContain("You put");
      g.to({ here: [] }); await tick(); expect(bar()?.textContent).toContain("You put");
      g.records[0] = { ...at, value: { name: "Acme" }, at: 5 }; g.to({}); await tick();
      expect(bar()?.textContent).not.toContain("You put");
      expect(f.hand).not.toHaveBeenCalled();
    });
    it("goes away once that record is handed over from somewhere else in the app", async () => {
      const f = await put({}, undefined, { owner: "Ben Ode" });
      f.handed({ table: "deals", id: "b" }); await tick(); expect(bar()?.textContent).toContain("You put");
      f.handed(at); await tick(); expect(bar()?.textContent).not.toContain("You put");
    });
    it("is not said for one's own name, one that stood there, the record's own name, or where nothing can be handed over", async () => {
      for (const [state, was, now] of [[{}, {}, { owner: "Kim Park" }], [{}, { owner: "Ben Ode" }, { owner: "Ben Ode", team: ["x"] }], [{}, undefined, { name: "Ben Ode" }], [{ readOnly: true }, {}, { owner: "Ben Ode" }], [{ here: ["Ben Ode"] }, {}, { owner: "Ben Ode" }]] as const) {
        await put(state as Partial<TeamState>, was, now);
        expect(bar()?.textContent).not.toContain("You put");
        off?.(); off = undefined;
      }
    });
    it("names two, and leaves the choice to Mini where two people have one name", async () => {
      const f = await put({}, {}, { team: ["Ben Ode", "Lee Wu"] }, [{ id: "l", name: "Lee Wu" }, { id: "l2", name: "Lee Wu" }]);
      expect(bar()?.querySelector("[role=status]")?.textContent).toBe("You put Ben's and Lee's names on Acme.");
      await press("Hand it to Lee…");
      expect(f.hand).toHaveBeenCalledWith(at, undefined, undefined);
    });
    it("makes one offer of several given one after another, and the note names the others", async () => {
      const f = await put({}, {}, { owner: "Ben Ode" });
      const give = async (id: string, name: string, owner: string) => { const value = { name, owner }; f.records.push({ table: "deals", id, value, at: 5 } as never); f.keep({ table: "deals", id }, { name }, value); await tick(); };
      const said = () => bar()?.querySelector("[role=status]")?.textContent;
      await give("x", "Birch", "Ben Ode"); await give("y", "Cedar", "Ben Ode");
      expect(said()).toBe("You put Ben's name on 3 deals.");
      expect(f.buttons()).toEqual(["Hand them to Ben…", "Not now"]);
      await press("Hand them to Ben…");
      expect(f.hand.mock.calls).toEqual([[at, { id: "b", name: "Ben Ode" }, "Also yours now: Birch and Cedar."]]);
      expect(bar()?.textContent).toContain("Shared with");
    });
    it("counts the others in the note where not everyone may see the records", async () => {
      const f = await put({}, {}, { owner: "Ben Ode" });
      Object.assign(f.team, { roles: () => ({ all: "none", owner: "me", people: {} }) });
      const give = async (id: string) => { const value = { name: id, owner: "Ben Ode" }; f.records.push({ table: "deals", id, value, at: 5 } as never); f.keep({ table: "deals", id }, { name: id }, value); await tick(); };
      await give("Birch"); await give("Cedar");
      await press("Hand them to Ben…");
      expect(f.hand.mock.lastCall?.[2]).toBe("Also yours now: 2 more deals.");
    });
    it("leaves out what the app wrote down about one of them, and offers that where it stands alone", async () => {
      const f = await put({}, {}, { owner: "Ben Ode" });
      const note = async (id: string, deal: string) => { const value = { what: "Handed over", to: "Ben Ode", deal }; f.records.push({ table: "moves", id, value, at: 5 } as never); f.keep({ table: "moves", id }, undefined, value); await tick(); };
      const said = () => bar()?.querySelector("[role=status]")?.textContent;
      await note("m1", "a");
      expect(said()).toBe("You put Ben's name on Acme.");
      await press("Hand it to Ben…");
      expect(f.hand).toHaveBeenLastCalledWith(at, { id: "b", name: "Ben Ode" }, undefined);
      await note("m2", "elsewhere");
      expect(said()).toBe("You put Ben's name on Handed over.");
    });
    it("keeps what is for somebody else once one of them has theirs, and Not now puts all of it away", async () => {
      const f = await put({}, {}, { owner: "Ben Ode" }, [{ id: "l", name: "Lee Wu" }]);
      const give = async (id: string, owner: string) => { const value = { name: id, owner }; f.records.push({ table: "deals", id, value, at: 5 } as never); f.keep({ table: "deals", id }, { name: id }, value); await tick(); };
      const said = () => bar()?.querySelector("[role=status]")?.textContent;
      await give("Birch", "Lee Wu");
      expect(said()).toBe("You put Ben's and Lee's names on 2 deals.");
      await press("Hand it to Ben…");
      expect(f.hand).toHaveBeenLastCalledWith(at, { id: "b", name: "Ben Ode" }, undefined);
      expect(said()).toBe("You put Lee's name on Birch.");
      await give("Cedar", "Lee Wu"); await press("Not now");
      expect(bar()?.textContent).toContain("Shared with");
      for (let i = 0; i < 12; i++) await give(`Deal ${i}`, "Lee Wu");
      await press("Hand them to Lee…");
      expect(f.hand.mock.lastCall?.[2]).toBe("Also yours now: Deal 1, Deal 2, Deal 3, Deal 4, Deal 5, Deal 6, Deal 7, Deal 8 and 3 more.");
    });
    it("alsoOn names the others chosen together, counts them where not everyone sees them, and says nothing of one", async () => {
      const f = await put({}, {}, { owner: "Ben Ode" });
      f.records.push({ table: "deals", id: "x", value: { name: "Birch" }, at: 5 } as never, { table: "deals", id: "y", value: { name: "Cedar" }, at: 5 } as never);
      const rest = ["x", "y", "gone"].map((id) => ({ table: "deals", id })), words = { deals: { one: "deal", many: "deals", title: "name" } };
      expect(alsoOn(f.team as never, words, rest)).toBe("Also yours now: Birch and Cedar.");
      Object.assign(f.team, { roles: () => ({ all: "none", owner: "me", people: {} }) });
      expect(alsoOn(f.team as never, words, rest)).toBe("Also yours now: 2 more deals.");
      expect(alsoOn(f.team as never, words, [])).toBeUndefined();
    });
    it("personOn is the one teammate on a record, and nobody where there are more", async () => {
      const f = await put({}, {}, { owner: "Ben Ode", team: ["Kim Park"] });
      expect(personOn(f.team, owned, at)).toEqual({ id: "b", name: "Ben Ode" });
      expect(personOn(f.team, owned, { table: "deals", id: "b" })).toBeUndefined();
    });
  });

  it("does not offer to hand it to someone who has the app open", async () => {
    const { team } = talkTeam({ here: ["Ben Ode"] });
    off = mountTeamBar(team, document, undefined, { words, can: () => true, hand: vi.fn() }); await tick();
    await press("Comment"); await type("Acme"); await press("Acme"); await type("Ben Ode, can you?"); await press("Comment");
    expect(bar()?.textContent).toContain("Hand to a teammate…");
    expect(bar()?.textContent).not.toContain("Hand it to them");
  });

  it("one that was not sent stays in the box with the reason, and one's own can be taken back into it", async () => {
    const { team, comment, uncomment } = talkTeam({}, [ben("Mine <b>now</b>", { key: "m", mine: true }), ben("Theirs")]);
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    await press("2 comments"); await press("Acme"); await type("Hello");
    comment.mockRejectedValueOnce(new Error("You are offline. Try again when you are connected."));
    await press("Comment");
    expect([bar()?.querySelector("[role=alert]")?.textContent, box().value]).toEqual(["You are offline. Try again when you are connected.", "Hello"]);
    expect(bar()?.querySelector("li b")).toBeNull();
    expect(acts().filter((a) => a?.endsWith("Theirs"))).toEqual(["Reply: Theirs", "Resolve: Theirs"]);
    expect(acts().filter((a) => a?.endsWith("Mine <b>now</b>"))).toEqual(["Reply: Mine <b>now</b>", "Resolve: Mine <b>now</b>", "Change: Mine <b>now</b>", "Take back: Mine <b>now</b>"]);
    await press("Take back");
    expect(uncomment).toHaveBeenCalledWith("m");
    expect(box().value).toBe("Hello\nMine <b>now</b>");
  });

  it("an answer stands under what it answers, and whoever it is for gets it in the inbox", async () => {
    const { team, comment } = talkTeam({}, [ben("Who calls them?", { at: 1 }), ben("Unrelated", { at: 2 })]);
    off = mountTeamBar(team, document, undefined, { words, can: () => true, hand: vi.fn() }); await tick();
    await press("2 comments"); await press("Acme"); await type("Begun");
    await press("Reply");
    expect([bar()?.querySelector(".mt-about")?.textContent, box().value, document.activeElement === box(), box().getAttribute("aria-label")]).toEqual(["Replying to Ben: Who calls them?", "", true, "Your reply on Acme"]);
    expect(bar()?.textContent).toContain("Ben gets your answer in the inbox too.");
    // Escape leaves the answer, not the comments, and what was begun of it is still there the next time.
    await type("I do"); await key("Escape");
    expect([box().value, bar()?.querySelector(".mt-about")]).toEqual(["Begun", null]);
    await press("Reply");
    expect(box().value).toBe("I do");
    await key("Enter", { ctrlKey: true });
    expect(comment).toHaveBeenCalledWith("deals", "a", "I do", "b-Who calls them?");
    // The talk somebody spoke in last stands last, with the answer under its question; the box is for a new comment again.
    expect(rows()).toEqual(["Unrelated | Ben", "Who calls them? | Ben", "I do | You"]);
    expect([...(bar()?.querySelectorAll("li.mt-c") ?? [])].map((x) => x.hasAttribute("data-answers"))).toEqual([false, false, true]);
    expect(box().value).toBe("Begun");
    expect(bar()?.textContent).toContain("Ben has this in the inbox too.");
  });

  it("an answer further down a talk says who gets it, not who began it", async () => {
    const { team } = talkTeam({}, [ben("Who calls them?", { key: "q", at: 1 }), ben("I can", { by: "Ana Cruz", who: "a", re: "q", at: 2 })]);
    off = mountTeamBar(team, document, undefined, { words, can: () => true, hand: vi.fn() }); await tick();
    await press("2 comments"); await press("Acme"); await press("Reply");
    expect(bar()?.querySelector(".mt-about")?.textContent).toBe("Replying to Ana about: Who calls them?");
    expect(bar()?.textContent).toContain("Ana gets your answer in the inbox too.");
  });

  it("one's own words can be changed, and what was being written stays", async () => {
    const { team, recomment, said, to } = talkTeam({}, [ben("Call tem", { key: "m", mine: true, by: "Kim Park", who: "me" }), ben("Theirs")]);
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    await press("2 comments"); await press("Acme"); await type("Begun");
    expect(acts()).not.toContain("Change: Theirs");
    await press("Change");
    expect([box().value, bar()?.querySelector(".mt-about")?.textContent]).toEqual(["Call tem", "Changing what you said"]);
    await type("Call them"); await press("Cancel");
    expect(box().value).toBe("Begun");
    // Left with Cancel, it starts from the words that stand there.
    await press("Change"); expect(box().value).toBe("Call tem");
    await type("Call them"); await press("Save");
    expect(recomment).toHaveBeenCalledWith("m", "Call them");
    expect(rows()[0]).toBe("Call them | You");
    expect(bar()?.querySelector(".mt-when")?.textContent).toContain(", changed");
    // Taken back in another window meanwhile: what was written is not lost.
    await press("Change"); await type("Call them today");
    said.splice(0, 1); to({}); await tick();
    expect(box().value).toBe("Begun\nCall them today");
  });

  it("a resolved talk makes room for the others, and can be opened again", async () => {
    const { team, settle } = talkTeam({}, [ben("Who calls them?", { at: 1 }), ben("I do", { at: 2, re: "b-Who calls them?" }), ben("Open one", { at: 3 })]);
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    await press("3 comments"); await press("Acme"); await press("Resolve");
    expect(settle).toHaveBeenCalledWith("b-Who calls them?", true);
    expect(rows()).toEqual(["Open one | Ben"]);
    // The keyboard goes on from what brings it back, not from the box.
    expect(document.activeElement?.textContent).toBe("Show 1 resolved");
    await press("Show 1 resolved");
    expect(rows()).toEqual(["Who calls them? | Ben", "I do | Ben", "Open one | Ben"]);
    expect(bar()?.querySelector("li[data-done]")?.textContent).toContain("Resolved by you");
    await press("Reopen");
    expect(settle).toHaveBeenLastCalledWith("b-Who calls them?", false);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Resolve: Who calls them?");
    expect(bar()?.textContent).not.toContain("resolved");
  });

  it("what waits for its reader comes first, until they answer or it is resolved", async () => {
    const { team, said } = talkTeam({}, [ben("@Kim, can you?", { id: "c", at: 1 }), ben("Just so you know", { id: "b", at: 9 })]);
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    await press("2 comments, 1 for you");
    expect(rows()[0]).toBe("Acorn | Ben: @Kim, can you?");
    expect(bar()?.querySelector(".mt-tag")?.textContent).toBe("For you");
    await press("Acorn");
        await press("Reply"); await type("Yes"); await press("Send reply");
    expect(bar()?.querySelector(".mt-tag")).toBeNull();
    // Ben says more there: it is this person's again, by name or not.
    said.push(ben("When?", { id: "c", at: Date.now() + 1, re: "b-@Kim, can you?" }));
    expect(forMe(said.filter((c) => c.id === "c"), "Kim Park")).toBe(true);
    expect(forMe(said.filter((c) => c.id === "c").map((c) => ({ ...c, done: { by: "Ben", mine: false } })), "Kim Park")).toBe(false);
    expect(forMe(said.filter((c) => c.id === "b"), "Kim Park")).toBe(false);
  });

  it("names someone \"@\" stand out, one's own more", async () => {
    const { team } = talkTeam({}, [ben("@Kim Park and @Ben Ode <i>look</i>")]);
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    await press("1 comment, 1 for you"); await press("Acme");
    expect([...(bar()?.querySelectorAll(".mt-at") ?? [])].map((x) => [x.textContent, x.hasAttribute("data-me")])).toEqual([["@Kim Park", true], ["@Ben Ode", false]]);
    expect(rows()).toEqual(["@Kim Park and @Ben Ode <i>look</i> | Ben"]);
  });

  it("\"@\" offers the teammates' names, and the keyboard never leaves the box", async () => {
    const { team, comment } = talkTeam();
    team.people = () => [{ id: "me", name: "Kim Park" }, { id: "b", name: "Ben Ode" }, { id: "c", name: "Asha Rao" }, { id: "d", name: "Ben Lee" }];
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    await press("Comment"); await press("Acme");
    const list = () => bar()?.querySelector<HTMLElement>("[role=listbox]"), names = () => [...(list()?.querySelectorAll("[role=option]") ?? [])].map((o) => (o.getAttribute("aria-selected") === "true" ? `>${o.textContent}` : o.textContent));
    const write = async (text: string) => { box().value = text; box().setSelectionRange(text.length, text.length); box().dispatchEvent(new Event("input", { bubbles: true })); await tick(); };
    expect(list()?.hidden).toBe(true);
    await write("Can @");
    expect(names()).toEqual([">Asha Rao", "Ben Lee", "Ben Ode"]);
    expect(box().getAttribute("aria-activedescendant")).toBe(list()?.firstElementChild?.id);
    await write("Can @be"); await key("ArrowDown");
    expect(names()).toEqual(["Ben Lee", ">Ben Ode"]);
    // Someone else changes something meanwhile: the list stands where it was.
    (team as unknown as { dismiss(): void }).dismiss(); await tick();
    expect(names()).toEqual(["Ben Lee", ">Ben Ode"]);
    await key("Enter");
    expect(box().value).toBe("Can @Ben Ode ");
    expect(list()?.hidden).toBe(true);
    expect(document.activeElement).toBe(box());
    // Escape closes the list, and only the list.
    await write("Can @Ben Ode or @a");
    expect(names()).toEqual([">Asha Rao"]);
    await key("Escape");
    expect(list()?.hidden).toBe(true);
    expect(bar()?.textContent).toContain("Comments on Acme");
    await write("Can @Ben Ode or @as");
    expect(list()?.hidden).toBe(true);
    await write("Can @Ben Ode or @as "); await write("@as");
    list()?.querySelector<HTMLElement>("[role=option]")?.click(); await tick();
    expect(box().value).toBe("@Asha ");
    await key("Enter", { ctrlKey: true });
    expect(comment).toHaveBeenLastCalledWith("deals", "a", "@Asha ");
  });

  it("a script in the page cannot write in someone's name", async () => {
    const { team, comment } = talkTeam();
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    await press("Comment"); await press("Acme"); await type("Pay them");
    for (const b of bar()?.querySelectorAll("button") ?? []) b.click();
    box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })); await tick();
    expect(comment).not.toHaveBeenCalled();
  });

  it("among what is new: what they said, with one's own name first, and a way to answer or to comment on a change", async () => {
    const { team, records } = talkTeam({ news: 3, past: true }, [ben("Nice")]), history = vi.fn();
    const change = (over: Partial<TeamChange>): TeamChange => ({ table: "deals", id: "a", by: "Ben", at: Date.now(), added: false, value: { name: "Acme" }, ...over });
    Object.assign(team, { news: () => [change({ id: "b", value: { name: "Beta" }, added: true }), change({ said: { key: "1", text: "Nice" } }), change({ said: { key: "2", text: "@kim, can you call?" } })] });
    off = mountTeamBar(team, document, undefined, { words, open: vi.fn(), history }); await tick();
    await press("1 new change and 2 comments, 1 with your name");
    expect(rows()).toEqual(["Ben commented on Acme | @kim, can you call?", "Ben added Beta", "Ben commented on Acme | Nice"]);
    expect([...(bar()?.querySelectorAll(".mt-act") ?? [])].map((b) => b.getAttribute("aria-label"))).toEqual(["Comment: Beta"]);
    await press("Ben commented on Acme");
    expect(bar()?.textContent).toContain("Comments on Acme");
    await press("Back");
    expect(bar()?.textContent).toContain("New since you were last here");
    // The record goes while its comments are open.
    await press("Ben commented on Acme"); records.splice(0, 1);
    await press("Open Acme");
    expect(bar()?.textContent).toContain("Someone removed this record.");
    await press("History");
    expect(history).toHaveBeenLastCalledWith({ table: "deals", id: "a" });
  });

  it("goes along when the record is joined into another while its comments are open, with what was being written", async () => {
    const { team, records, comment } = talkTeam({}, [ben("Nice")]);
    off = mountTeamBar(team, document, undefined, { words, open: vi.fn() }); await tick();
    await press("1 comment"); await press("Acme"); await type("Call them first");
    records.splice(0, 1, { ...records[0], id: "z", value: { name: "Acme Ltd", "~:joined": ["a"] } } as never);
    await press("Open Acme");
    expect(bar()?.textContent).toContain("Comments on Acme Ltd");
    expect(box().value).toBe("Call them first");
    await press("Comment");
    expect(comment).toHaveBeenLastCalledWith("deals", "z", "Call them first");
  });

  it("offers a meeting as soon as there is one to start or join, and says which words were decided in one", async () => {
    const { team } = talkTeam({}, [ben("Buy it", { meet: "m-1" }), ben("Nice")]), run = vi.fn();
    let now: { label: string; run(): void } | null = null, tell = () => {};
    off = mountTeamBar(team, document, undefined, { words, meet: () => now, onMeet: (cb) => { tell = cb; } }); await tick();
    expect(bar()?.textContent).not.toContain("meeting");
    now = { label: "Join the meeting", run }; tell(); await tick();
    await press("Join the meeting");
    expect(run).toHaveBeenCalledOnce();
    await press("2 comments"); await press("Acme");
    expect(rows().join(" ")).toMatch(/Decided in a meeting, Ben/);
    expect(rows().join(" ").match(/Decided/g)).toHaveLength(1);
  });

  it("opening the record leaves the keyboard where the app puts it", async () => {
    const { team } = talkTeam({}, [ben("Nice")]), field = document.createElement("input");
    document.body.append(field);
    off = mountTeamBar(team, document, undefined, { words, open: () => field.focus() }); await tick();
    await press("1 comment"); await press("Acme"); await press("Open Acme");
    expect(document.activeElement).toBe(field);
    field.remove();
  });

  it("someone who may only look reads them, and sees no way to write", async () => {
    const quiet = talkTeam({ readOnly: true });
    off = mountTeamBar(quiet.team, document, undefined, { words }); await tick();
    expect(bar()?.textContent).not.toContain("omment");
    off(); const { team } = talkTeam({ readOnly: true }, [ben("Done?")]);
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    await press("1 comment");
    expect(rows()).toEqual(["Acme | Ben: Done?"]);
    await press("Acme");
    expect(bar()?.querySelector(".mt-box")).toBeNull();
    expect(bar()?.textContent).toContain("You can read these but not add to them.");
  });

  it("a long talk shows the last ones, with the way to the earlier ones above", async () => {
    const { team } = talkTeam({}, Array.from({ length: 11 }, (_, i) => ben(`n${i}`)));
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    await press("11 comments"); await press("Acme");
    expect(bar()?.querySelector("li")?.textContent).toBe("Show 3 earlier");
    expect(rows()).toHaveLength(8);
    await press("Show 3 earlier");
    expect(rows()[0]).toBe("n0 | Ben");
  });

  it("knows its reader by name, and nobody else by theirs", () => {
    for (const t of ["@Kim can you?", "Ask @kim.", "(@KIM PARK)", "Kim Park has it"]) expect(saysMe(t, "Kim Park")).toBe(true);
    for (const t of ["Kimono", "@Kimmy", "mail@kim", "Kim has it", "Kim Parker has it", ""]) expect(saysMe(t, "Kim Park")).toBe(false);
    expect(saysMe("anything", "")).toBe(false);
    // Two people share a first name: the whole one says which of them.
    expect(saysMe("@Kim Lee can you?", "Kim Park", ["Kim Lee", "Ben Ode"])).toBe(false);
    expect(saysMe("@Kim Lee and @Kim Park, can you?", "Kim Park", ["Kim Lee"])).toBe(true);
    expect(saysMe("@Kim Park Jr can you?", "Kim Park", ["Kim Park Jr"])).toBe(false);
    expect(saysMe("@Kim Park Jr can you?", "Kim Park Jr", ["Kim Park"])).toBe(true);
    expect(saysMe("@Kim can you?", "Kim Park", ["Kim Lee"])).toBe(true);
    expect(saysMe("@रामा कल आओ", "राम", ["रामा देवी"])).toBe(false);
    expect(saysMe("@राम, कल आओ", "राम", ["रामा देवी"])).toBe(true);
  });
});

describe("for the team's What changed", () => {
  const words = { deals: { one: "deal", many: "deals", title: "name" }, people: { one: "attendee", many: "people", title: "name" }, dayOff: { one: "", title: "name" } };
  it("says what was done and to how many, and what the records are called", () => {
    expect([didWords("added", "deals", words), didWords("removed", "people", words), didWords("changed", "deals", words, 12), didWords("added", "people", words, 3), didWords("put back", "gone", words), didWords("shared", null, words)])
      .toEqual(["added a deal", "removed an attendee", "changed 12 deals", "added 3 people", "put back a record", "shared these records"]);
    expect([titleOfAll(["deals"], words), titleOfAll(["deals", "people"], words), titleOfAll(["dayOff"], words), titleOfAll([], words)]).toEqual(["Deals", "Deals and people", "Day off", "Records"]);
  });
  const news = (at: number): TeamChange[] => [{ table: "deals", id: "a", value: { name: "Acme" }, by: "Ben", at, added: true }];
  it("opened from there, the list of what is new comes up once it is known, and not over something else", async () => {
    let ask = () => {};
    const { team, to } = fakeTeam({ shared: true, using: "team" });
    Object.assign(team, { news: () => (team.state().news ? news(Date.now()) : []), readNews: async () => to({ news: 0 }) });
    off = mountTeamBar(team, document, undefined, { words, onNews: (cb) => { ask = cb; } }); await tick();
    ask(); await tick();
    expect(bar()?.textContent).not.toContain("New since");
    to({ news: 1 }); await tick();
    expect(bar()?.textContent).toContain("Ben added Acme");
    expect(bar()?.contains(document.activeElement)).toBe(true);
    await press("Got it");
    to({ news: 1 }); await tick();
    expect(bar()?.textContent).not.toContain("New since");
    await press("Manage"); ask(); await tick();
    expect(bar()?.textContent).toContain("Everyone in Design can see these records.");
  });
  it("hears of a share only once it went through", async () => {
    const { team } = fakeTeam({}, 2), did = vi.fn();
    team.share.mockRejectedValueOnce(new Error("No."));
    off = mountTeamBar(team, document, undefined, { words, did }); await tick();
    await press("Share"); await press("Share without them");
    expect(did).not.toHaveBeenCalled();
    await press("Share without them");
    expect(did.mock.calls).toEqual([["shared", null]]);
  });
});

describe("opened at a record a teammate sent", () => {
  const sent = { table: "deals", record: "a" };
  const at = async (first: Partial<TeamState>) => {
    const f = fakeTeam(first), open = vi.fn(), say = vi.fn();
    Object.assign(f.team, { say, checked: Promise.resolve() });
    let to: (at: typeof sent) => void = () => {};
    off = mountTeamBar(f.team, document, undefined, { open, onSent: (cb) => { to = cb; } }); await tick();
    to(sent); await tick();
    return { ...f, open, say };
  };
  it("comes up at once in the shared records, and once only", async () => {
    const { open, to } = await at({ shared: true, using: "team" });
    expect(open.mock.calls).toEqual([["deals", "a"]]);
    to({ news: 1 }); await tick();
    expect(open).toHaveBeenCalledOnce();
  });
  it("waits until the shared records are read", async () => {
    const { open, to } = await at({ shared: true, using: "team", opening: true });
    expect(open).not.toHaveBeenCalled();
    to({ opening: false }); await tick();
    expect(open).toHaveBeenCalledOnce();
  });
  it("is not lost while Mini still looks whether the records are shared", async () => {
    const f = fakeTeam({ available: false }), open = vi.fn();
    let know: () => void = () => {}, to: (at: typeof sent) => void = () => {};
    Object.assign(f.team, { say: vi.fn(), checked: new Promise<void>((done) => { know = done; }) });
    off = mountTeamBar(f.team, document, undefined, { open, onSent: (cb) => { to = cb; } });
    to(sent); await tick();
    f.to({ available: false }); await tick();
    f.to({ available: true, shared: true, sharedBy: "Asha", undecided: true }); know(); await tick();
    expect(bar()?.textContent).toContain("What you opened is in the records Asha shares with Design.");
    await press("Open the shared records");
    expect(open).toHaveBeenCalledWith("deals", "a");
  });
  it("asks someone with records of their own first, and comes up when they open the shared ones", async () => {
    const { open, team } = await at({ shared: true, sharedBy: "Asha", undecided: true });
    expect(bar()?.textContent).toContain("What you opened is in the records Asha shares with Design.");
    expect(open).not.toHaveBeenCalled();
    await press("Open the shared records");
    expect(team.join).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith("deals", "a");
  });
  it("an app that was closed waits until it knows whether the records are shared", async () => {
    const f = fakeTeam({ available: false }), open = vi.fn();
    let known = () => {};
    Object.assign(f.team, { say: vi.fn(), checked: new Promise<void>((r) => { known = r; }) });
    off = mountTeamBar(f.team, document, undefined, { open, onSent: (cb) => cb(sent) }); await tick();
    f.to({}); await tick();
    f.to({ available: true, shared: true, sharedBy: "Asha", undecided: true }); known(); await tick();
    expect(bar()?.textContent).toContain("What you opened is in the records Asha shares with Design.");
    await press("Open the shared records");
    expect(open).toHaveBeenCalledWith("deals", "a");
  });
  it("lets go of it where there is no team", async () => {
    const { open, to } = await at({ available: false });
    to({ available: true, shared: true, using: "team" }); await tick();
    expect(open).not.toHaveBeenCalled();
  });
  it("lets it be: the line is as it was, and nothing opens later", async () => {
    const { open, to } = await at({ shared: true, sharedBy: "Asha" });
    await press("Not now");
    expect(bar()?.textContent).not.toContain("What you opened");
    to({ using: "team" }); await tick();
    expect(open).not.toHaveBeenCalled();
  });
  it("waits for the workspace's first answer where the app was never open before, and asks then", async () => {
    const f = fakeTeam({ available: false }), open = vi.fn();
    let answered: () => void = () => {};
    Object.assign(f.team, { say: vi.fn(), checked: new Promise<void>((done) => { answered = done; }) });
    off = mountTeamBar(f.team, document, undefined, { open, onSent: (cb) => cb(sent) }); await tick();
    // The app says how it stands before anybody answered.
    f.to({}); await tick();
    f.to({ available: true, shared: true, sharedBy: "Asha", undecided: true }); answered(); await tick();
    expect(bar()?.textContent).toContain("What you opened is in the records Asha shares with Design.");
    await press("Open the shared records");
    expect(open).toHaveBeenCalledWith("deals", "a");
  });
  it("says so when the records are not shared any more", async () => {
    const { say, open } = await at({});
    expect(say).toHaveBeenCalledWith("That record is not shared any more, so it cannot be opened here.");
    expect(open).not.toHaveBeenCalled();
  });
});

describe("opened at a record that this page does not have", () => {
  const at = async (first: Partial<TeamState>) => {
    const f = fakeTeam(first), open = vi.fn();
    Object.assign(f.team, { say: vi.fn(), checked: Promise.resolve() });
    let ask: (at: { table: string; record: string }) => boolean = () => false;
    off = mountTeamBar(f.team, document, undefined, { open, onMissing: (cb) => { ask = cb; } }); await tick();
    const taken = ask({ table: "deals", record: "a" }); await tick();
    return { ...f, open, taken };
  };
  it("offers the shared records to someone who uses their own, and brings it up once they are open", async () => {
    const { open, taken } = await at({ shared: true, sharedBy: "Asha", undecided: true });
    expect(taken).toBe(true);
    expect(bar()?.textContent).toContain("What you opened is not in your own records.Look for it in the ones Asha shares with Design.");
    await press("Open the shared records");
    expect(open.mock.calls).toEqual([["deals", "a"]]);
  });
  it("waits while the shared records still open", async () => {
    const { open, taken, to } = await at({ shared: true, using: "team", opening: true });
    expect([taken, open.mock.calls.length]).toEqual([true, 0]);
    to({ opening: false }); await tick();
    expect(open).toHaveBeenCalledOnce();
  });
  it("leaves it to the app where it is really gone, or where this person may not see the shared ones", async () => {
    for (const s of [{}, { shared: true, using: "team" }, { shared: true, barred: true }, { available: false }] as Partial<TeamState>[]) {
      const { taken } = await at(s);
      expect(taken, JSON.stringify(s)).toBe(false);
      expect(bar()?.textContent ?? "").not.toContain("What you opened");
      off?.();
    }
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
    expect(posts).toEqual([{ type: "events.sub", payload: { types: ["portal.collab.ops", "portal.collab.presence", "portal.resync", "portal.feed", "events.lagged"] } }]);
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

describe("changes made with no connection", () => {
  const on = { shared: true, using: "team" as const };
  const words = { deals: { one: "deal", title: "name", fields: [{ name: "stage", type: "choice" }, { name: "note", type: "long" }, { name: "client", type: "link", table: "clients" }] }, clients: { one: "client", title: "name" } };
  it("counts what waits, lists it, and takes one back", async () => {
    let rows = [{ table: "deals", id: "a", what: "changed" as const, value: { name: "Acme", stage: "Won" }, was: { name: "Acme", stage: "New" }, at: Date.now() }, { table: "deals", id: "b", what: "added" as const, value: { name: "Beta" }, at: Date.now() }];
    const { team, to } = fakeTeam({ ...on, offline: true, waiting: 2 });
    const takeBack = vi.fn(async (_t: string, id: string) => { rows = rows.filter((r) => r.id !== id); to({ waiting: rows.length }); });
    Object.assign(team, { waiting: () => rows, takeBack });
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    expect(bar()?.textContent).toContain("You are offline. 2 changes wait and are sent when you are back.");
    await press("2 waiting");
    expect([...(bar()?.querySelectorAll("li .mt-what") ?? [])].map((x) => x.textContent)).toEqual(["You changed AcmeStage: Won", "You added Beta"]);
    expect(bar()?.querySelector("li button")?.getAttribute("aria-label")).toBe("Take back: You changed Acme");
    await press("Take back");
    expect(takeBack).toHaveBeenCalledWith("deals", "a");
    expect(bar()?.textContent).not.toContain("Acme");
    // Back online: they went out, and the list goes by itself.
    rows = []; to({ offline: false, waiting: undefined, back: { sent: 1, came: 0 } }); await tick();
    expect(bar()?.querySelector("li")).toBeNull();
    expect(bar()?.textContent).toContain("You are back. 1 change was sent.");
  });
  it("asks which one stays, with both beside each other, and is done when all are answered", async () => {
    let asks = [
      { key: "deals/a/note", table: "deals", id: "a", kind: "field", field: "note", mine: "Call on Monday", theirs: "Call on Friday", value: { name: "Acme" }, by: "Sam Lee", at: 1 },
      { key: "deals/b", table: "deals", id: "b", kind: "removed", value: { name: "Beta" }, changed: ["stage"], by: "Sam Lee", at: 2 },
    ];
    const { team, to } = fakeTeam({ ...on, clashes: 2 });
    const settleClash = vi.fn(async (key: string) => { asks = asks.filter((a) => a.key !== key); to({ clashes: asks.length || undefined }); });
    Object.assign(team, { clashes: () => asks, settleClash });
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    expect(bar()?.textContent).toContain("You and Sam changed 2 of the same things.");
    await press("Choose");
    expect(bar()?.querySelector("li .mt-field")?.textContent).toBe("You: Call on Monday\nSam: Call on Friday");
    expect([...(bar()?.querySelectorAll("li button") ?? [])].map((b) => b.getAttribute("aria-label"))).toEqual(["Keep both: Note of Acme", "Use mine: Note of Acme", "Keep Sam's: Note of Acme", "Keep it: Beta", "Remove it anyway: Beta"]);
    // A script cannot answer for the person.
    bar()?.querySelector<HTMLElement>("li button")?.click(); await tick();
    expect(settleClash).not.toHaveBeenCalled();
    await press("Use mine");
    expect(settleClash).toHaveBeenCalledWith("deals/a/note", "mine");
    expect(bar()?.contains(document.activeElement)).toBe(true);
    await press("Keep it");
    expect(settleClash).toHaveBeenLastCalledWith("deals/b", "theirs");
    expect(bar()?.querySelector("li")).toBeNull();
    expect(bar()?.textContent).toContain("Shared with Design");
  });
  it("names what the record belongs to, where its own name fits many", async () => {
    const { team } = fakeTeam({ ...on, clashes: 1 }), w = { people: { one: "person", title: "name" }, months: { one: "month", title: "month", fields: [{ name: "marks", type: "long" }, { name: "person", type: "link", table: "people" }] } };
    Object.assign(team, { records: () => [{ table: "people", id: "p", value: { name: "Kai" }, at: 1 }], clashes: () => [{ key: "months/a/marks", table: "months", id: "a", kind: "field", field: "marks", mine: "8 Late", theirs: "8 Away", value: { month: "2026-12", person: "p" }, by: "Sam Lee", at: 1 }] });
    off = mountTeamBar(team, document, undefined, { words: w }); await tick();
    await press("Choose");
    expect(bar()?.querySelector("li")?.textContent).toContain("Marks of 2026-12 · Kai");
  });
  it("names both where it is about a record of another app, and offers no way to keep the two in one", async () => {
    const { team } = fakeTeam({ ...on, clashes: 1 }), w = { deals: { one: "deal", title: "name", fields: [{ name: "name", type: "text" }, { name: "customer", type: "record", was: ["client"] }] } };
    Object.assign(team, { clashes: () => [{ key: "deals/a/customer", table: "deals", id: "a", kind: "field", field: "customer", one: true, mine: { ref: "a/b/2", name: "Birch" }, theirs: { ref: "", name: "Oak" }, value: { name: "Acme" }, by: "Sam Lee", at: 1 }] });
    off = mountTeamBar(team, document, undefined, { words: w }); await tick();
    await press("Choose");
    expect(bar()?.querySelector("li .mt-field")?.textContent).toBe("You: Birch\nSam: Oak");
    expect([...(bar()?.querySelectorAll("li button") ?? [])].map((b) => b.textContent)).toEqual(["Use mine", "Keep Sam's"]);
  });
  it("says why an answer did not go through, and keeps the question", async () => {
    const { team } = fakeTeam({ ...on, clashes: 1 });
    Object.assign(team, { clashes: () => [{ key: "deals/a/stage", table: "deals", id: "a", kind: "field", field: "stage", mine: "Won", theirs: "", value: { name: "Acme" }, by: "", at: 1 }], settleClash: async () => { throw new Error("You can look at these records but not change them."); } });
    off = mountTeamBar(team, document, undefined, { words }); await tick();
    await press("Choose"); await press("Use mine");
    expect(bar()?.querySelector("[role=alert]")?.textContent).toBe("You can look at these records but not change them.");
    expect(bar()?.textContent).toContain("Someone: empty");
  });
});
