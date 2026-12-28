// @vitest-environment happy-dom
// Going away and covering, in the shell against a small stand-in for the Portal: what the dialog says to the workspace, what the one
// who covers finds and writes down, and the way back. state/cover.e2e.test.ts does the same against the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { backId, backValue, leftId, leftValue, yesId, yesValue } from "../state/cover";
import { openGiven, resetAwayDaysForTests, wireAwayDays } from "../state/awayDays";
import { awaySheet, lookCover, openAway, resetCoverForTests, wireCover } from "../state/coverStore";
import { __resetPeopleHereForTests } from "../state/peopleHere";
import { readAnew } from "../state/sameRead";
import { apps, contexts, eventTaps, layout, status, toasts } from "../state/store";
import { myStatus, resetStatusForTests, sayStatus, statusScope, wireStatus } from "../state/teamStatus";
import { dayAfter, statusEntryId, statusValue } from "../state/teamStatusLogic";
import { must } from "../testSupport";
import { AwayDialog } from "./AwayDialog";
import { CoverCard } from "./CoverCard";
import { StatusHint } from "./StatusHint";

const BOARD = "dev.mini.teamboard";
type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, unknown>>, writes: [] as string[], reads: [] as string[], asked: [] as string[], tasks: [] as object[], seq: 0, refuse: "", noPeople: false, slowPeople: null as Promise<void> | null, slowStatus: 0, one: {} as Record<string, object>, notYours: false }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    const at = /\/collab\/(?:workspace|project)\/([^/]+)\/([a-z-]+)/.exec(path);
    if (!at) return {};
    if (method === "GET") portal.reads.push(`${decodeURIComponent(at[1])}/${at[2]}`);
    if (method === "GET" && at[2] === "status" && portal.slowStatus) await new Promise((r) => setTimeout(r, portal.slowStatus));
    const key = `${decodeURIComponent(at[1])}/${at[2]}`;
    portal.rooms[key] ??= {};
    const room = portal.rooms[key] as Record<string, Entry>;
    if (method === "GET") return structuredClone({ head: portal.seq, entries: room });
    if (portal.refuse === at[2]) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    portal.writes.push(key);
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (portal.notYours && op.op === "del") { rejected.push({ i, code: "not_yours" }); return; }
      if (op.ifSeq !== undefined && op.ifSeq !== (room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict", seq: room[op.id]?.seq ?? 0 }); return; }
      portal.seq++;
      if (op.op === "set") room[op.id] = { value: structuredClone(op.value), seq: portal.seq, by: "u_me", at: Date.now() }; else delete room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    return { applied, rejected };
  };
  const members = [["u_me", "Asha", "member"], ["u_ben", "Ben", "member"], ["u_vic", "Vic", "viewer"]].map(([userId, name, role]) => ({ userId, name, role }));
  const api = async (_a: string, _m: string, path: string) => {
    await Promise.resolve(); portal.asked.push(path);
    if (path.endsWith("/members")) { await portal.slowPeople; if (portal.noPeople) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never); return { members }; }
    if (path.startsWith("tasks/")) { const t = portal.one[path.slice(6)]; if (!t) throw new m.HostError(404, { code: "not_found", message: "gone" } as never); return structuredClone(t); }
    return path.startsWith("orgs/org/tasks") ? structuredClone({ tasks: portal.tasks }) : {};
  };
  return { ...m, req, api: { ...m.api, portal: api, coreSettings: async () => ({}), saveCoreSettings: async () => ({}) } };
});

let root: HTMLElement;
let stop: () => void = () => {};
const flush = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const words = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim();
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => words(b) === name || b.textContent === name);
const click = async (name: string) => { await act(async () => { must(button(name), name).click(); }); await flush(); };
const field = (label: string) => must([...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))?.parentElement?.querySelector<HTMLInputElement>("input, textarea, select"), label);
const fill = async (label: string, v: string, ms = 5) => { const el = field(label); await act(async () => { el.value = v; el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); }); await flush(ms); };
const room = (name: string, ws = "ws") => (portal.rooms[`acc/${ws}/${name}`] ?? {}) as Record<string, Entry>;
const put = (name: string, id: string, value: unknown, by: string) => { const key = `acc/ws/${name}`; portal.rooms[key] ??= {}; portal.rooms[key][id] = { value, seq: ++portal.seq, by, at: Date.now() }; };
const day = dayAfter(Date.now(), 4), start = new Date(`${day}T00:00`).getTime();
const benAway = (over: object = {}) => put("status", statusEntryId("u_ben"), statusValue({ text: "Away", at: 5, until: start, day, cover: { id: "u_me", name: "Asha", note: "Ana may call.\nSay yes." }, ...over }), "u_ben");
const task = (id: string, title: string, due: string, project: object | null = null) => ({ id, title, due, done: false, scope: { workspace: { id: "ws", name: "Design" }, project } });
const show = async (quiet = false) => { await act(async () => { wireStatus(); { const a = wireCover(), b = wireAwayDays(); stop = () => { a(); b(); }; } render(h("div", {}, h(CoverCard, { quiet }), h(AwayDialog, {})), root); }); await flush(); await flush(); };
const cards = () => [...document.querySelectorAll(".cover h2")].map((x) => x.textContent);
/** The Portal says that a room changed, without what changed. */
const heard = async (name: string) => { await act(async () => { readAnew(); for (const tap of [...eventTaps]) tap({ type: "portal.collab.ops", account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, target: { id: `core/${name}` } } as never); }); await flush(); await flush(); };
const mine = (ws = "ws") => room("status", ws)[statusEntryId("u_me")]?.value as Record<string, unknown> | undefined;

/** The Portal says that something happened to a task. What there is to read is read at once: only `later` waits as Home does. */
const onTask = async (id: string, action: string, detail: object = {}, workspaceId = "ws", later = false) => { await act(async () => { for (const tap of [...eventTaps]) tap({ type: "portal.event", account: "acc", orgId: "org", action, targetType: "task", targetId: id, workspaceId, detail } as never); }); if (later) await flush(1550); else await act(() => lookCover()); await flush(); };
const readOf = (part: string) => [...portal.reads, ...portal.asked].filter((p) => p.includes(part));
/** What this person may do in the workspace from now on. */
const role = (r: string) => { const t = structuredClone(contexts.value) as unknown as { accounts: { orgs: { workspaces: { role: string }[] }[] }[] }; for (const w of t.accounts[0].orgs[0].workspaces) w.role = r; contexts.value = t as never; };

/** The workspace has a project, which is `inFront` or not. */
const withProject = (inFront = false) => { const t = structuredClone(contexts.value) as unknown as { active: { project?: string }; accounts: { orgs: { workspaces: { projects: object[] }[] }[] }[] }; t.accounts[0].orgs[0].workspaces[0].projects = [{ id: "p1", name: "Atlas", role: "member" }]; if (inFront) t.active.project = "p1"; contexts.value = t as never; };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); resetStatusForTests(); resetCoverForTests(); resetAwayDaysForTests(); __resetPeopleHereForTests();
  Object.assign(portal, { rooms: {}, writes: [], reads: [], asked: [], tasks: [], seq: 0, refuse: "", noPeople: false, slowPeople: null, slowStatus: 0, one: {}, notYours: false });
  status.value = "online" as never; toasts.value = []; layout.value = { mode: 1, items: [] } as never;
  apps.value = [{ id: BOARD, enabled: true, scope: { kind: "local" }, manifest: { id: BOARD, name: "Board", views: ["main", "mine"].map((id) => ({ id, title: id, slots: ["pane"] })) } }] as never;
  contexts.value = {
    active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
    accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Asha" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: ["ws", "ws2"].map((id) => ({ id: `acc/${id}`, name: id === "ws" ? "Design" : "Sales", role: "member", projects: [] })) }] }],
  } as never;
});
afterEach(async () => { stop(); await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); resetStatusForTests(); resetCoverForTests(); resetAwayDaysForTests(); });

describe("going away", () => {
  it("says until when, who covers and what they should know, and the other workspaces only the first of these", async () => {
    portal.tasks = [task("t1", "Pay the venue", dayAfter(Date.now(), 1)), task("t2", "Much later", dayAfter(Date.now(), 40))];
    await show(); await act(async () => { openAway(); }); await flush(230);
    expect([...field("Who covers for you").querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Nobody", "Ben"]);
    await fill("Back on", day, 230);
    expect(must(dialog()).textContent).toContain("1 task of yours is due before you are backPay the venue".replace("back", "back."));
    await fill("Who covers for you", "u_ben");
    await fill("What should Ben know?", "Ana may call");
    expect(must(dialog()).textContent).toMatch(/Teammates read: “Asha says: Away, until .+\. Ben covers”/);
    await click("Ask Ben to cover");
    expect(awaySheet.value).toBeNull();
    expect(mine()).toMatchObject({ text: "Away", day, cover: { id: "u_ben", name: "Ben", note: "Ana may call" } });
    expect(mine("ws2")).toMatchObject({ text: "Away", day });
    expect(mine("ws2")).not.toHaveProperty("cover");
    expect(toasts.value.map((x) => x.text)).toEqual(["Ben covers for you, and finds it on Home"]);
    expect(cards()).toEqual(["Ben covers for you"]);
  });

  it("wants a day after today, keeps what was typed when it does not get through, and works with nobody to cover", async () => {
    await show(); await act(async () => { openAway(); }); await flush();
    await fill("Back on", dayAfter(Date.now(), 0));
    await click("Say you are away");
    expect(must(dialog()?.querySelector("[role=alert]")).textContent).toContain("Pick the day you are back");
    await fill("Back on", day);
    portal.refuse = "status";
    await click("Say you are away");
    expect(must(dialog()?.querySelector("[role=alert]")).textContent).toContain("Not saved. Mini cannot reach your team right now.");
    portal.refuse = "";
    await click("Say you are away");
    expect(mine()).toMatchObject({ text: "Away", day });
    expect(cards()).toEqual([]);
  });

  it("says so when the people cannot be read, and reads them again", async () => {
    portal.noPeople = true;
    await show(); await act(async () => { openAway(); }); await flush();
    expect(must(dialog()).textContent).toContain("Mini could not read who is here");
    portal.noPeople = false;
    await click("Try again");
    expect(field("Who covers for you").querySelectorAll("option")).toHaveLength(2);
  });

  it("asks whoever was named only once it is known that they are here, and says why it waits", async () => {
    const days = { from: dayAfter(Date.now(), 0), to: dayAfter(Date.now(), 2), cover: { id: "u_ben", name: "Ben" } }, main = () => must(button("Ask Ben to cover"));
    let come = () => {}; portal.slowPeople = new Promise<void>((r) => { come = r; });
    await show(); await act(async () => { openGiven(must(statusScope.value), days); }); await flush();
    expect(main().disabled).toBe(true);
    expect(document.getElementById(main().getAttribute("aria-describedby") ?? "")?.textContent).toBe("Looking whether Ben is here to ask.");
    expect((field("Who covers for you") as unknown as HTMLSelectElement).selectedOptions[0].textContent).toBe("Ben");
    await act(async () => { come(); }); await flush();
    expect(main().disabled).toBe(false);
    await click("Cancel");

    // It cannot be read: they try again, or say that nobody does.
    portal.slowPeople = null; portal.noPeople = true; __resetPeopleHereForTests(); readAnew();
    await act(async () => { openGiven(must(statusScope.value), days); }); await flush();
    expect(main().disabled).toBe(true);
    expect(document.getElementById(main().getAttribute("aria-describedby") ?? "")?.textContent).toContain("it cannot ask Ben to cover yet");
    await click("Nobody covers");
    expect(document.activeElement?.textContent).toBe("Try again");
    await click("Say you are away");
    expect(mine()).toMatchObject({ text: "Away" });
    expect(mine()).not.toHaveProperty("cover");
  });

  it("keeps count of the same absence only: a changed end adds to it, an older one is not part of it", async () => {
    const list = () => (must(room("starters")[leftId("u_me")]).value as { tasks: string[] }).tasks;
    put("starters", leftId("u_me"), leftValue(dayAfter(Date.now(), -9), { id: "u_ben", name: "Ben" }, ["old"]), "u_me");
    portal.tasks = [task("t1", "Pay the venue", dayAfter(Date.now(), 1))];
    await show(); await act(async () => { await sayStatus("Out sick", { until: start, day }); openAway(); }); await flush();
    await fill("Who covers for you", "u_ben"); await click("Ask Ben to cover");
    expect(list()).toEqual(["t1"]);
    // Finished meanwhile, and she stays a day longer.
    portal.tasks = [task("t2", "Send the agenda", dayAfter(Date.now(), 2))];
    await click("Change…"); await fill("Back on", dayAfter(Date.now(), 5), 230); await click("Save changes");
    expect(list()).toEqual(["t1", "t2"]);
  });

  it("starts with the words of a status that already says you are away, and not with those of one that does not", async () => {
    await show(); await act(async () => { await sayStatus("Out sick", { until: start, day }); openAway(); }); await flush();
    expect(field("In a few words").value).toBe("Out sick");
    await click("Cancel");
    await act(async () => { await sayStatus("In a meeting", { until: Date.now() + 3_600_000 }); openAway(); }); await flush();
    expect(field("In a few words").value).toBe("Away");
  });
  it("opens again with what was said, keeps the cover while only the words change, and ends with one press", async () => {
    await show(); await act(async () => { await sayStatus("Away", { until: start, day }, { id: "u_ben", name: "Ben", note: "Ana may call" }); }); await flush();
    await act(async () => { await sayStatus("On holiday", { until: start, day }); }); await flush();
    expect(myStatus.value).toMatchObject({ text: "On holiday", cover: { id: "u_ben" } });
    await click("Change…");
    expect([field("Back on").value, field("In a few words").value, field("Who covers for you").value, field("What should Ben know?").value]).toEqual([day, "On holiday", "u_ben", "Ana may call"]);
    await click("Cancel");
    await click("I am back");
    expect(mine()).toBeUndefined();
    expect([cards(), toasts.value.at(-1)?.text]).toEqual([[], "Your team sees that you are back"]);
    // Another end is another absence.
    await act(async () => { await sayStatus("Away", { until: start, day }, { id: "u_ben", name: "Ben" }); await sayStatus("Lunch", {}); });
    expect(myStatus.value).not.toHaveProperty("cover");
  });
});

describe("said once, in Schedule", () => {
  const inDays = (n: number) => dayAfter(Date.now(), n), ben = { id: "u_ben", name: "Ben" };
  /** Days away as Schedule keeps them. */
  const shared = (from: number, to: number, over: object = {}, by = "u_me", id = `k~${by}`) => put("schedule-away", id, { from: inDays(from), to: inDays(to), name: "Asha", words: "On holiday", cover: ben, ...over }, by);
  const values = () => [field("Back on").value, field("In a few words").value, field("Who covers for you").value];

  it("starts filled in with the days, the words and the cover, and leaves what is being typed", async () => {
    shared(1, 3); shared(0, 9, { words: "Not hers" }, "u_ben", "forged~u_me"); shared(30, 31, {}, "u_me", "later~u_me");
    await show(); await act(async () => { openAway(); });
    await vi.waitFor(() => expect(values()).toEqual([inDays(4), "On holiday", "u_ben"]));
    expect(must(dialog()).textContent).toContain("Filled in from your days away in Schedule.");
    await click("Cancel");
    await act(async () => { openAway(); });
    const el = field("In a few words"); await act(async () => { el.value = "Off sick"; el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(20);
    expect(values()[1]).toBe("Off sick");
  });

  it("takes the days and the cover from a project, leaves its words there, and says where else the words are read", async () => {
    withProject(true);
    portal.rooms["p1/schedule-away"] = { "k~u_me": { value: { from: inDays(1), to: inDays(3), name: "Asha", words: "At the client in Rome", cover: ben }, seq: 1, by: "u_me", at: 1 } };
    await show(); await act(async () => { openAway(); });
    await vi.waitFor(() => expect(values()).toEqual([inDays(4), "Away", "u_ben"]));
    expect(must(field("In a few words").parentElement?.parentElement).textContent).toContain("Also seen in Sales.");
    await click("Cancel");
    // The workspace's own Schedule has words for everybody.
    shared(1, 3); readAnew();
    await act(async () => { openAway(); });
    await vi.waitFor(() => expect(values()).toEqual([inDays(4), "On holiday", "u_ben"]));
    await click("Cancel");
    const at = { ...must(statusScope.value), kind: "project" as const, projectId: "p1" };
    await act(async () => { openGiven(at, { from: inDays(0), to: inDays(2), words: "At the client in Rome", cover: ben }); }); await flush();
    expect(values()).toEqual([inDays(3), "Away", "u_ben"]);
  });

  it("offers to ask on the first day, once, and not again after Not now or once it was said", async () => {
    shared(0, 2);
    await show();
    await vi.waitFor(() => expect(cards()).toEqual(["Your days away have begun"]));
    expect(root.textContent).toContain("Ben is not told yet that you count on them");
    expect([portal.writes, toasts.value.map((x) => x.text)]).toEqual([[], ["Your days away have begun. Ben is not told yet that you count on them."]]);
    await click("Ask Ben to cover…");
    expect(values()).toEqual([inDays(3), "On holiday", "u_ben"]);
    await click("Ask Ben to cover");
    expect(mine()).toMatchObject({ text: "On holiday", day: inDays(3), cover: ben });
    expect(cards()).toEqual(["Ben covers for you"]);
    // Back sooner than Schedule says: these days were dealt with, on every computer.
    await click("I am back");
    expect(cards()).toEqual([]);
    stop(); await act(async () => { render(null, root); }); localStorage.clear(); resetStatusForTests(); resetCoverForTests(); resetAwayDaysForTests(); toasts.value = [];
    await show(); await flush(30);
    expect([cards(), toasts.value]).toEqual([[], []]);
  });

  it("stays away after Not now, for days that have not begun, for a viewer, and when it cannot be read", async () => {
    shared(0, 2);
    await show(); await vi.waitFor(() => expect(cards()).toHaveLength(1));
    await click("Not now");
    expect(cards()).toEqual([]);
    const again = async () => { stop(); await act(async () => { render(null, root); }); resetStatusForTests(); resetCoverForTests(); resetAwayDaysForTests(); toasts.value = []; await show(); await flush(30); return [cards(), toasts.value]; };
    expect(await again()).toEqual([[], []]);
    localStorage.clear(); portal.rooms = {}; shared(1, 2);
    expect(await again()).toEqual([[], []]);
    shared(0, 2); role("viewer");
    expect(await again()).toEqual([[], []]);
  });

  it("opens from Schedule with what was said there, for this workspace and days that have begun only, and names nobody who cannot cover", async () => {
    await show();
    const at = must(statusScope.value), days = { from: inDays(0), to: inDays(2), words: "Trip" };
    await act(async () => { openGiven({ ...at, workspaceId: "acc/ws2" }, days); openGiven(at, { ...days, from: inDays(1) }); openGiven(at, { from: inDays(-3), to: inDays(-1) }); openGiven({ ...at, kind: "personal" }, days); });
    expect(awaySheet.value).toBeNull();
    await act(async () => { openGiven(at, { ...days, cover: { id: "u_vic", name: "Vic" } }); }); await flush();
    expect(values()).toEqual([inDays(3), "Trip", ""]);
    expect(must(dialog()).textContent).toContain("You named Vic in Schedule, who can’t cover here. Choose somebody else.");
    await click("Cancel");
    role("viewer");
    await act(async () => { openGiven(must(statusScope.value), days); });
    expect([awaySheet.value, toasts.value.at(-1)?.text]).toEqual([null, "You can only look at this workspace, so nobody can be asked to cover for you here."]);
  });
});

describe("covering", () => {
  it("is told once, sees what cannot wait, and writes down what the other should know", async () => {
    benAway();
    portal.tasks = [1, 2, 3, 4].map((n) => task(`t${n}`, `Task ${n}`, dayAfter(Date.now(), n - 1), n === 1 ? { id: "p", name: "Launch" } : null));
    await show();
    expect(portal.asked).toContain("orgs/org/tasks?assignee=user%3Au_ben");
    const card = must(document.querySelector(".cover"));
    expect(cards()[0]).toMatch(/^You cover for Ben until /);
    expect(card.textContent).toContain("4 tasks are due before then");
    expect(card.textContent).toContain("Ana may call.\nSay yes.");
    expect(card.querySelectorAll("li")).toHaveLength(3);
    expect(must(card.querySelector("li")).textContent).toContain("Launch");
    await click("Show all 4");
    expect(card.querySelectorAll("li")).toHaveLength(4);
    expect(toasts.value.map((x) => x.text)).toEqual([cards()[0]]);

    await click("Note something for Ben…");
    expect(document.activeElement).toBe(field("What should Ben know"));
    expect(must(button("Keep it for Ben")).disabled).toBe(true);
    await fill("What should Ben know", "Ana called.");
    portal.refuse = "starters";
    await click("Keep it for Ben");
    expect(must(card.querySelector("[role=alert]")).textContent).toContain("Mini cannot reach your team");
    portal.refuse = "";
    await click("Keep it for Ben");
    expect(room("starters")[backId("u_ben", "u_me")]?.value).toEqual({ v: 1, byName: "Asha", words: "Ana called." });
    expect(must(card.querySelector("div.cover-words")).textContent).toBe("For Ben when they are backAna called.");
    // More comes up, and the note grows.
    await click("Add to your note…");
    expect(field("What should Ben know").value).toBe("Ana called.");
    await fill("What should Ben know", "Ana called.\nPaid the venue.");
    await click("Keep it for Ben");
    expect(room("starters")[backId("u_ben", "u_me")]?.value).toMatchObject({ words: "Ana called.\nPaid the venue." });

    // The same absence is no news a second time.
    stop(); await act(async () => { render(null, root); }); resetStatusForTests(); resetCoverForTests(); resetAwayDaysForTests(); toasts.value = [];
    await show();
    expect([cards().length, toasts.value]).toEqual([1, []]);
  });

  it("has the tasks, the meetings and the duty days in one list, each opening its place, and says yes with one press", async () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone, ben = { id: "u_ben", name: "Ben" }, at = start - 2 * 86_400_000 + 36_000_000;
    benAway();
    portal.tasks = [task("t1", "Pay the venue", dayAfter(Date.now(), 1))];
    put("schedule", "e1", { title: "Launch review", kind: "meeting", start: at, end: at + 1_800_000, host: ben, attendees: [] }, "u_vic");
    put("duties", "duty.a", { title: "Support", people: [ben], every: "day", start: dayAfter(Date.now(), 0), zone, name: "Ben" }, "u_vic");
    apps.value = [...apps.value, { id: "dev.mini.schedule", enabled: true, scope: { kind: "local" }, manifest: { id: "dev.mini.schedule", name: "Schedule", views: [{ id: "main", title: "Main", slots: ["pane"] }] } }] as never;
    await show();
    await vi.waitFor(() => expect(document.querySelectorAll(".cover li").length).toBeGreaterThan(1));
    const card = must(document.querySelector(".cover"));
    expect(card.textContent).toMatch(/1 task, 1 meeting and \d duty days? before then|1 task and 1 meeting before then/);
    expect(card.textContent).toContain("Launch reviewThey run it ");
    await act(async () => { must([...card.querySelectorAll<HTMLButtonElement>("li button")].find((b) => b.textContent?.includes("Launch review"))).click(); });
    expect(JSON.stringify(layout.value)).toContain('"eventId":"e1"');

    await click("I’ll cover");
    expect(room("starters")[yesId("u_ben", "u_me")]?.value).toEqual({ v: 1, day, tasks: ["t1"] });
    expect(button("I’ll cover")).toBeUndefined();
    expect(card.textContent).toContain("You said yes");
    expect(toasts.value.at(-1)).toMatchObject({ text: "Ben sees that you cover", action: "Undo" });
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    expect(room("starters")[yesId("u_ben", "u_me")]).toBeUndefined();
    expect(button("I’ll cover")).toBeDefined();
    portal.refuse = "starters";
    await click("I’ll cover");
    expect(toasts.value.at(-1)?.text).toContain("Mini cannot reach your team");
    expect(must(button("I’ll cover")).disabled).toBe(false);
  });

  it("reads the tasks again for what can change them, the meetings for places of this workspace, and nothing for the rest", async () => {
    withProject();
    benAway(); portal.tasks = [task("t1", "Pay the venue", dayAfter(Date.now(), 1))];
    await show(); await flush(300);
    const since = async (f: () => Promise<void>) => { portal.reads = []; portal.asked = []; await f(); return [readOf("orgs/org/tasks").length, readOf("/schedule").length, readOf("/starters").length]; };
    const drag = (app: string, scope: object) => async () => { await act(async () => { readAnew(); for (const tap of [...eventTaps]) tap({ type: "portal.collab.ops", account: "acc", orgId: "org", scope, target: { id: app } } as never); }); await act(() => lookCover()); await flush(); };
    expect(await since(() => onTask("t9", "task.update", { fields: ["due"] }, "ws2"))).toEqual([0, 0, 0]);
    expect(await since(() => onTask("t9", "task.update", { fields: ["title"] }))).toEqual([0, 0, 0]);
    expect(await since(() => onTask("t9", "task.assign", { assignee: "user:u_vic" }))).toEqual([0, 0, 0]);
    expect(await since(drag("dev.mini.schedule/schedule", { kind: "workspace", workspaceId: "ws2" }))).toEqual([0, 0, 0]);
    expect(await since(drag("dev.mini.schedule/schedule", { kind: "project", projectId: "p1", workspaceId: "ws" }))).toEqual([0, 2, 0]);
    portal.tasks = [task("t1", "Pay the venue", dayAfter(Date.now(), 1)), task("t9", "Call Ana", dayAfter(Date.now(), 1))];
    expect(await since(() => onTask("t9", "task.assign", { assignee: "user:u_ben" }))).toEqual([1, 0, 0]);
    expect(root.textContent).toContain("Call Ana");
    portal.tasks = [];
    expect(await since(() => onTask("t1", "task.move", {}, "ws", true))).toEqual([1, 0, 0]);
    expect(root.textContent).not.toContain("Pay the venue");
  });

  it("offers nothing that would fail to somebody who can only look", async () => {
    benAway(); portal.tasks = [task("t1", "Pay the venue", dayAfter(Date.now(), 1))]; role("viewer");
    await show();
    expect(cards()[0]).toMatch(/^You cover for Ben until /);
    expect([button("I’ll cover"), button("Note something for Ben…")]).toEqual([undefined, undefined]);
    expect(portal.writes).toEqual([]);
  });

  it("keeps what an agent added to the note while the person was writing in it", async () => {
    const note = backId("u_ben", "u_me"), kept = () => room("starters")[note]?.value;
    benAway(); put("starters", note, backValue("Ana called.", "Asha"), "u_me");
    await show();
    await click("Add to your note…");
    await fill("What should Ben know", "Ana called.\nThe hall is booked.");
    put("starters", note, backValue("Ana called.\nPaid the venue.", "Asha", "Claude"), "u_me");
    await heard("starters");
    expect(field("What should Ben know").value).toBe("Ana called.\nThe hall is booked.");
    await click("Keep it for Ben");
    // Nothing is written over unread: what was added stands under their own words, for them to look at.
    expect(kept()).toMatchObject({ words: "Ana called.\nPaid the venue." });
    expect(must(document.querySelector(".cover [role=alert]")).textContent).toContain("More was added to this note");
    expect(field("What should Ben know").value).toBe("Ana called.\nThe hall is booked.\nPaid the venue.");
    await click("Keep it for Ben");
    expect(kept()).toMatchObject({ words: "Ana called.\nThe hall is booked.\nPaid the venue." });
    expect(button("Add to your note…")).toBeDefined();
  });

  it("leaves a note that is being written when the other is back early, and it still reaches them", async () => {
    benAway();
    await show();
    await click("Note something for Ben…");
    await fill("What should Ben know", "The venue wants an answer today.");
    delete room("status")[statusEntryId("u_ben")];
    await heard("status");
    expect(cards()).toEqual(["You no longer cover for Ben"]);
    expect(field("What should Ben know").value).toBe("The venue wants an answer today.");
    await click("Keep it for Ben");
    expect(room("starters")[backId("u_ben", "u_me")]?.value).toMatchObject({ words: "The venue wants an answer today." });
    expect(cards()).toEqual([]);
  });

  it("is nothing for whoever does not cover, and names nobody while Mini is locked or presenting", async () => {
    benAway({ cover: { id: "u_vic", name: "Vic" } });
    await show();
    expect([cards(), toasts.value]).toEqual([[], []]);
    const el = document.createElement("div");
    await act(async () => { render(h(StatusHint, { scope: { account: "acc", workspaceId: "ws" } as never, people: [{ id: "u_ben", name: "Ben" }] }), el); });
    expect(el.textContent).toMatch(/^Ben says: Away, until .+\. Vic covers$/);
    benAway(); resetStatusForTests(); stop();
    await show(true);
    expect(root.textContent).toBe("");
  });
});

describe("back again", () => {
  it("reads what the one who covered wrote, and it goes when they have it", async () => {
    put("starters", backId("u_me", "u_ben"), backValue("Ana called.\nAll is well.", "Ben", "Claude"), "u_ben");
    put("starters", backId("u_me", "u_vic"), backValue("I am not Vic", "Vic"), "u_ben");
    await show();
    expect(cards()).toEqual(["Ben covered for you"]);
    expect(must(document.querySelector(".cover-words")).textContent).toBe("Ana called.\nAll is well.");
    expect(root.textContent).toMatch(/Written .+ via Claude/);
    await click("Got it: what Ben wrote");
    expect(cards()).toEqual([]);
    expect(Object.keys(room("starters"))).toEqual([backId("u_me", "u_vic")]);
  });

  it("puts a note away also where the Portal leaves taking it out to whoever wrote it", async () => {
    portal.notYours = true;
    put("starters", backId("u_me", "u_ben"), backValue("Ana called.", "Ben"), "u_ben");
    await show();
    await click("Got it: what Ben wrote");
    expect(cards()).toEqual([]);
    // More that he writes later is new.
    put("starters", backId("u_me", "u_ben"), backValue("Ana called.\nTwice.", "Ben"), "u_ben");
    await heard("starters");
    expect(cards()).toEqual(["Ben covered for you"]);
  });

  it("says whether the one who covers said yes, then what came of the tasks, with the note, until Got it", async () => {
    const one = (id: string, title: string, who: string, done = false) => { portal.one[id] = { task: { id, title, assignee: `user:${who}`, assigneeLabel: "Ben" }, standing: { done } }; };
    portal.tasks = [task("t1", "Pay the venue", dayAfter(Date.now(), 1)), task("t2", "Send the agenda", dayAfter(Date.now(), 2)), task("t3", "Order chairs", dayAfter(Date.now(), 2)), task("t4", "Deleted since", dayAfter(Date.now(), 2))];
    await show(); await act(async () => { openAway(); }); await flush();
    await fill("Back on", day); await fill("Who covers for you", "u_ben"); await click("Ask Ben to cover");
    // By id alone: a title may be of a project that not everybody here can open.
    expect(room("starters")[leftId("u_me")]?.value).toEqual({ v: 1, day, cover: { id: "u_ben", name: "Ben" }, tasks: ["t1", "t4", "t3", "t2"] });
    expect(root.textContent).toContain("They have not answered yet");
    put("starters", yesId("u_me", "u_ben"), yesValue(day, ["t1"]), "u_ben");
    await heard("starters");
    expect(root.textContent).toContain("They said yes");

    put("starters", backId("u_me", "u_ben"), backValue("The venue is paid.", "Ben"), "u_ben");
    one("t1", "Pay the venue", "u_me", true); one("t2", "Send the agenda", "u_ben"); one("t3", "Order chairs", "u_me");
    await click("I am back"); await flush();
    expect(cards()).toEqual(["Ben covered for you"]);
    expect(root.textContent).toContain("1 done, 1 with Ben now, 1 still yours");
    expect(root.textContent).toContain("The venue is paid.");
    await click("Back to work…");
    expect(JSON.stringify(layout.value)).toContain('"tasks":["t1","t2"]');
    await click("Got it: what came of your tasks");
    expect([cards(), room("starters")[leftId("u_me")]?.value, Object.keys(room("starters"))]).toEqual([[], { v: 1, day, cover: { id: "u_ben", name: "Ben" }, tasks: [] }, [leftId("u_me")]]);
  });

  it("asks once when Home comes up, and then only for the task that changed", async () => {
    for (const n of [1, 2, 3]) portal.one[`t${n}`] = { task: { id: `t${n}`, title: `Task ${n}`, assignee: "user:u_me" }, standing: { done: false } };
    put("starters", leftId("u_me"), leftValue(day, { id: "u_ben", name: "Ben" }, ["t1", "t2", "t3"]), "u_me");
    // Whether she is away herself comes later than cards share a read.
    portal.slowStatus = 350;
    await show(); await vi.waitFor(() => expect(cards()).toEqual(["Ben covered for you"]), 5000); await flush(300);
    expect([cards(), readOf("ws/starters").length, readOf("tasks/").length]).toEqual([["Ben covered for you"], 1, 3]);
    expect(root.textContent).toContain("3 still yours");
    portal.reads = []; portal.asked = [];
    await onTask("t9", "task.update", { fields: ["column"] });
    expect(readOf("")).toEqual([]);
    portal.one.t2 = { task: { id: "t2", title: "Task 2", assignee: "user:u_me" }, standing: { done: true } };
    await onTask("t2", "task.move");
    expect([readOf("tasks/"), readOf("starters")]).toEqual([["tasks/t2"], []]);
    expect(root.textContent).toContain("1 done, 2 still yours");
    // Somebody writes in the room, about something else: no task is asked for.
    portal.reads = []; portal.asked = [];
    await heard("starters");
    expect([readOf("tasks/"), readOf("starters").length]).toEqual([[], 1]);
    // One that changed while Home was away is asked for when it is up again.
    await act(async () => { render(null, root); });
    portal.one.t3 = { task: { id: "t3", title: "Task 3", assignee: "user:u_me" }, standing: { done: true } };
    portal.asked = [];
    await act(async () => { for (const id of ["t3", "t9"]) for (const tap of [...eventTaps]) tap({ type: "portal.event", account: "acc", orgId: "org", action: "task.move", targetId: id, workspaceId: "ws" } as never); }); await flush();
    expect(portal.asked).toEqual([]);
    await act(async () => { render(h("div", {}, h(CoverCard, { quiet: false })), root); }); await flush(); await flush();
    expect(readOf("tasks/")).toEqual(["tasks/t3"]);
    expect(root.textContent).toContain("2 done, 1 still yours");
  });

  it("says nothing of somebody else's list, or of an absence with nobody to cover", async () => {
    put("starters", leftId("u_me"), leftValue(day, { id: "u_ben", name: "Ben" }, ["t1"]), "u_ben");
    await show();
    expect(cards()).toEqual([]);
    expect(portal.asked.filter((p) => p.startsWith("tasks/"))).toEqual([]);
    portal.tasks = [task("t1", "Pay the venue", dayAfter(Date.now(), 1))];
    await act(async () => { openAway(); }); await flush(); await fill("Back on", day); await click("Say you are away");
    expect(room("starters")[leftId("u_me")]?.value).toEqual({ v: 1, day });
    expect(cards()).toEqual([]);
  });
});
