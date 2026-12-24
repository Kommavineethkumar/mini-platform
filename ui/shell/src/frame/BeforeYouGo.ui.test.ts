// @vitest-environment happy-dom
// "Before you go", from the status form to what is said on coming back, against a small stand-in for the Portal: its rooms, which stamp
// who wrote, the conversations of items, and the list of members. The hand-over goes the way it does in an item's discussion.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import { entryValue, parseEntry, type DiscussionEntry } from "@mini/types/discussionIndex";
import { resetAwayForTests } from "../state/awayHanded";
import { resetCoverForTests } from "../state/coverStore";
import { inboxItems } from "../state/inbox";
import { loadIndex, activeTeamScope, resetDiscussionsForTests, wireDiscussions } from "../state/itemDiscussions";
import { __resetPeopleHereForTests, showOpen, wirePeopleHere } from "../state/peopleHere";
import { apps, contexts, toasts } from "../state/store";
import { activityNews, closeActivity, openActivity, resetActivityForTests, wireActivity } from "../state/teamActivity";
import { beforeGo, resetStatusForTests, wireStatus } from "../state/teamStatus";
import { dayAfter, dayStart, statusEntryId } from "../state/teamStatusLogic";
import { must } from "../testSupport";
import { AwayDialog } from "./AwayDialog";
import { runCommand } from "./commands";
import { PresenceStack } from "./PresenceStack";
import { StatusHint } from "./StatusHint";
import { TeamActivity } from "./TeamActivity";

type Op = { op: string; id: string; value?: unknown; ifSeq?: number };
interface Row { value: unknown; seq: number; by: string; at: number }
interface Sent { conversation: string; body: string; clientId: string; subject?: string }
const portal = vi.hoisted(() => ({ rooms: new Map<string, Map<string, unknown>>(), head: 0, sent: [] as Sent[], down: false, refuse: "", role: "member", outside: "" }));
const room = (name: string) => must(portal.rooms.get(name) ?? portal.rooms.set(name, new Map()).get(name)) as Map<string, Row>;
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const json = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  const gone = () => { throw new m.HostError(502, { code: "upstream_error", message: "tcp connect error" } as never); };
  const at = (name: string) => (portal.rooms.get(name) ?? portal.rooms.set(name, new Map()).get(name)) as Map<string, { seq: number }>;
  const req = async (method: string, path: string, body?: { ops: Op[] }) => {
    const name = /\/collab\/workspace\/[^/]+\/([a-z]+)/.exec(path)?.[1];
    if (!name) return {};
    await Promise.resolve();
    if (portal.down) gone();
    const r = at(name);
    if (method === "GET") return json({ head: portal.head, entries: Object.fromEntries(r) });
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (r.get(op.id)?.seq ?? 0)) { rejected.push({ i, code: "conflict", current: r.get(op.id) }); return; }
      const seq = ++portal.head;
      if (op.op === "del") r.delete(op.id); else r.set(op.id, { value: json(op.value), seq, by: "u_me", at: 1 } as never);
      applied.push({ i, seq });
    });
    return { applied, rejected };
  };
  const names: Record<string, string> = { u_me: "Sara", u_leo: "Leo", u_priya: "Priya", u_view: "Vi" };
  const talk = (id: string, title: string) => ({ id, kind: "channel", title, open: true, scope: { kind: "workspace", id: "ws" }, org: "org", members: Object.keys(names).filter((u) => u !== portal.outside).map((u) => `user:${u}`), names: {}, mine: [], head: 1, createdAt: 1, lastAt: 1, createdBy: "u_leo", unread: 0 });
  const ask = async (_a: string, method: string, path: string, body?: Record<string, string>) => {
    await Promise.resolve();
    if (portal.down) gone();
    if (path.endsWith("/members")) return { members: Object.entries(names).map(([userId, name]) => ({ userId, name, role: userId === "u_view" ? "viewer" : "member" })) };
    const said = /conversations\/([^/?]+)\/messages/.exec(path)?.[1];
    if (method === "POST" && said) {
      if (portal.refuse && said.includes(portal.refuse)) gone();
      const known = portal.sent.findIndex((s) => s.clientId === body?.clientId), seq = known < 0 ? portal.sent.push({ conversation: said, ...body } as unknown as Sent) : known + 1;
      return { message: { id: `m${seq}`, conversation: said, seq: 10 + seq, from: "user:u_me", body: body?.body, subject: body?.subject, at: Date.now(), mentions: [], hops: 0 } };
    }
    if (method === "POST" && path.endsWith("conversations")) return { conversation: talk(`c_${(body?.title ?? "").split(":").pop()}`, body?.title ?? "") };
    const one = /conversations\/([^/?]+)$/.exec(path)?.[1];
    return one ? { conversation: talk(one, `comments:dev.mini.canvas:${one.slice(2)}`) } : { conversations: [] };
  };
  return { ...m, req, api: { ...m.api, portal: ask, coreSettings: async () => ({}), saveCoreSettings: async () => ({}) } };
});

const later = setTimeout;
const flush = () => act(async () => { for (let n = 0; n < 6; n++) { await new Promise((r) => later(r, 0)); for (let i = 0; i < 30; i++) await Promise.resolve(); } });
const leo = { id: "u_leo", name: "Leo" }, me = { id: "u_me", name: "Sara" };
const index = (key: string, more: Partial<DiscussionEntry> = {}) => {
  const id = discussionEntryId("dev.mini.canvas", key), seq = ++portal.head;
  room("items").set(id, { value: entryValue({ id, app: "dev.mini.canvas", key, title: key, conversation: `c_${key}`, count: 1, lastSeq: 1, lastAt: 100, last: leo, seq, ...more }), seq, by: "u_leo", at: 1 });
};
const mine = (key: string) => index(key, { with: { to: me, by: leo, at: 50 } });
const withNow = (key: string) => { const id = discussionEntryId("dev.mini.canvas", key), r = must(room("items").get(id)); return parseEntry({ id, value: r.value, seq: r.seq })?.with; };
const says = (who: string, text: string, days: number) => { const day = dayAfter(Date.now(), days); room("status").set(statusEntryId(who), { value: { v: 1, at: 5, text, until: dayStart(day), day }, seq: ++portal.head, by: who, at: 1 }); };

const tree = () => ({
  active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Acme", role: portal.role, workspaces: [{ id: "acc/ws", name: "Design", role: portal.role, projects: [] }] }] }],
}) as never;
let root: HTMLElement;
const words = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim();
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => words(b) === name);
const click = async (name: string) => { const b = must(button(name), name); await act(async () => { b.focus(); b.click(); }); await flush(); };
const step = () => document.querySelector<HTMLElement>(".people-go");
const rows = () => [...document.querySelectorAll<HTMLElement>(".people-go li")];
const choose = (key: string, who: string) => act(() => { const s = must(document.querySelector<HTMLSelectElement>(`select[aria-label="What to do with ${key}"]`)); s.value = who; s.dispatchEvent(new Event("change", { bubbles: true })); });
const open = async () => {
  contexts.value = tree();
  await act(async () => { wirePeopleHere(); wireStatus(); wireDiscussions(); wireActivity(); render(h("div", {}, h(PresenceStack, {}), h(TeamActivity, {}), h(AwayDialog, {})), root); });
  await flush();
  await act(async () => { runCommand("openPeopleHere"); });
  // The list is loaded when it is first opened.
  await vi.waitFor(() => expect(document.querySelector(".people")).not.toBeNull());
  await flush();
};
const goAway = async (ready = "Out today, until tomorrow") => { await open(); await click("Say how you are"); await click(ready); for (let i = 0; i < 100 && beforeGo.value?.up === false; i++) await flush(); };

beforeEach(() => {
  Object.assign(portal, { rooms: new Map(), head: 0, sent: [], down: false, refuse: "", role: "member", outside: "" });
  localStorage.clear();
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = []; toasts.value = []; inboxItems.value = []; showOpen.value = true;
});
afterEach(async () => {
  await act(async () => { closeActivity(); render(null, root); });
  root.remove();
  await act(async () => { resetStatusForTests(); resetCoverForTests(); resetDiscussionsForTests(); __resetPeopleHereForTests(); resetActivityForTests(); resetAwayForTests(); contexts.value = null; });
  await flush();
});

describe("before being away", () => {
  it("lists what waits, sends nothing by itself, and hands over what was chosen with one note", async () => {
    mine("Plan"); mine("Map"); mine("Budget"); index("Other"); says("u_priya", "Back on Friday", 20);
    await goAway();
    expect(rows().map((r) => r.dataset.id)).toHaveLength(3);
    expect(step()?.textContent).toContain("3 things in Design wait on you.");
    // It has the list's place, and nothing is chosen.
    expect(document.querySelector(".people")?.hasAttribute("data-going")).toBe(true);
    expect([...must(rows()[0]?.querySelector("select")).options].map((o) => o.text)).toEqual(["Leave it", "Hand over to Leo", expect.stringMatching(/^Hand over to Priya \(away: Back on Friday/)]);
    expect(button("Hand over 1 thing")).toBeUndefined();
    choose("Plan", "u_priya"); choose("Map", "u_leo");
    expect(portal.sent).toEqual([]);
    act(() => { const t = must(step()?.querySelector("textarea")); t.value = "Ask Bo first"; t.dispatchEvent(new InputEvent("input", { bubbles: true })); });
    await click("Hand over 2 things");
    expect(portal.sent.map((s) => [s.conversation, s.subject, s.body])).toEqual(expect.arrayContaining([["c_Plan", "handover", "@{user:u_priya} over to you: Ask Bo first"], ["c_Map", "handover", "@{user:u_leo} over to you: Ask Bo first"]]));
    expect(portal.sent).toHaveLength(2);
    expect([withNow("Plan")?.to.id, withNow("Map")?.to.id, withNow("Budget")?.to.id]).toEqual(["u_priya", "u_leo", "u_me"]);
    expect(step()?.textContent).toContain("With Priya now");
    // Taken back at once, it is with them from whoever gave it first.
    await click("Take back Plan");
    expect(withNow("Plan")).toMatchObject({ to: me, by: leo, at: 50 });
    await click("Done");
    expect(step()).toBeNull();
    expect(document.querySelector(".people")?.hasAttribute("data-going")).toBe(false);
  });

  it("keeps what went when one does not, and a second try tells nobody twice", async () => {
    mine("Plan"); mine("Map");
    portal.refuse = "Map";
    await goAway();
    choose("Plan", "u_leo"); choose("Map", "u_leo");
    await click("Hand over 2 things");
    expect(step()?.textContent).toContain("With Leo now");
    expect(step()?.querySelector('[role="alert"]')?.textContent).toContain("Not handed over.");
    portal.refuse = "";
    await click("Hand over 1 thing");
    expect(portal.sent.map((s) => s.conversation).sort()).toEqual(["c_Map", "c_Plan"]);
    expect(withNow("Map")?.to.id).toBe("u_leo");
  });

  it("says so when the teammate cannot open the place, and the item is not shown as with them", async () => {
    mine("Plan"); portal.outside = "u_leo";
    await goAway();
    choose("Plan", "u_leo");
    await click("Hand over 1 thing");
    expect(step()?.textContent).toContain("Leo cannot open this workspace, so they were not told.");
    // It is with them still, from whoever gave it.
    expect(withNow("Plan")).toMatchObject({ to: me, by: leo });
  });

  it("is not offered for an hour's status, or when nothing waits", async () => {
    mine("Plan");
    await goAway("In a meeting, for an hour");
    expect(step()).toBeNull();
    room("items").clear();
    await act(async () => { await loadIndex(must(activeTeamScope.value)); });
    await click("Clear your status"); await click("Say how you are"); await click("Out today, until tomorrow");
    expect(step()).toBeNull();
    expect(document.querySelector(".people")?.hasAttribute("data-going")).toBe(false);
  });

  it("leaves everything with one press", async () => {
    mine("Plan");
    await goAway();
    await click("Leave it all");
    expect(step()).toBeNull();
    expect(portal.sent).toEqual([]);
    expect(withNow("Plan")?.to.id).toBe("u_me");
  });
});

describe("after Going away", () => {
  const dialogAway = async (cover: string, save: string) => {
    await open(); await click("More for your team"); await click("Going away…");
    const who = must([...document.querySelectorAll<HTMLSelectElement>(".going-away select")].at(-1));
    await act(async () => { who.value = cover; who.dispatchEvent(new Event("change", { bubbles: true })); });
    await click(save);
    for (let i = 0; i < 40; i++) await flush();
  };

  it("says in one line what waits, and opens the step with who covers first", async () => {
    mine("Plan");
    await dialogAway("u_priya", "Ask Priya to cover");
    expect(toasts.value.map((t) => t.text)).toEqual(["Priya covers for you, and finds it on Home", "1 thing in Design waits on you"]);
    expect(step()).toBeNull();
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); });
    for (let i = 0; i < 100 && !beforeGo.value?.up; i++) await flush();
    expect([...must(rows()[0]?.querySelector("select")).options].map((o) => o.text)).toEqual(["Leave it", "Hand over to Priya (covers for you)", "Hand over to Leo"]);
    expect(portal.sent).toEqual([]);
  });

  it("does not open the step of one workspace beside the people of another", async () => {
    mine("Plan");
    await dialogAway("u_priya", "Ask Priya to cover");
    const press = must(toasts.value.at(-1)?.onAction);
    await act(async () => { contexts.value = null; });
    await act(async () => { press(); });
    expect(beforeGo.value).toBeNull();
  });

  it("says nothing more when nothing waits", async () => {
    index("Other");
    await dialogAway("", "Say you are away");
    expect(toasts.value.map((t) => t.text)).toEqual(["Your team sees that you are away"]);
  });
});

describe("coming back", () => {
  const sheet = async () => { await act(async () => { openActivity(); }); await flush(); return must(document.querySelector<HTMLElement>(".activity")); };
  const changed = async (key: string, more: Partial<DiscussionEntry>) => { index(key, more); await act(async () => { await loadIndex(must(activeTeamScope.value)); }); };

  it("says in What changed what came of it, once, and takes back what is still with somebody", async () => {
    mine("Plan"); mine("Map");
    await goAway();
    choose("Plan", "u_leo"); choose("Map", "u_leo");
    await click("Hand over 2 things"); await click("Done");
    await changed("Plan", { resolved: { by: leo, at: 2000 }, with: { to: leo, by: me, at: 1001 } });
    // Still away: nothing yet.
    expect(activityNews(() => true)).toBeNull();
    await click("Clear your status");
    expect(activityNews(() => true)).toBe("While you were away, Leo finished Plan");
    const s = await sheet();
    expect(s.querySelector(".activity-away")?.textContent).toContain("While you were away, Leo finished Plan. Map is still with Leo.");
    await click("Take back Map");
    expect(withNow("Map")).toMatchObject({ to: me, by: leo });
    await act(async () => { closeActivity(); }); await flush();
    expect(activityNews(() => true)).toBeNull();
    expect((await sheet()).querySelector(".activity-away")).toBeNull();
  });

  it("does not take back what somebody has passed on, and says who has it", async () => {
    mine("Map");
    await goAway();
    choose("Map", "u_leo");
    await click("Hand over 1 thing"); await click("Done"); await click("Clear your status");
    const s = await sheet();
    expect(s.querySelector(".activity-away")?.textContent).toContain("Map is still with Leo.");
    await changed("Map", { with: { to: { id: "u_priya", name: "Priya" }, by: leo, at: 3000 } });
    expect(s.querySelector(".activity-away")?.textContent).toContain("Map is with Priya now.");
    expect(button("Take back Map")).toBeUndefined();
  });

  it("does not take it back over somebody who passed it on in the same moment", async () => {
    mine("Map");
    await goAway();
    choose("Map", "u_leo");
    await click("Hand over 1 thing"); await click("Done"); await click("Clear your status");
    const s = await sheet();
    // Priya has it by now, and this window has not heard.
    index("Map", { with: { to: { id: "u_priya", name: "Priya" }, by: leo, at: 3000 } });
    await click("Take back Map");
    expect(withNow("Map")?.to.id).toBe("u_priya");
    expect(s.textContent).toContain("Priya has it now.");
  });
});

it("says beside a mention of somebody away who has the item they handed over", async () => {
  says("u_leo", "Back on Friday", 20);
  index("Plan", { with: { to: { id: "u_priya", name: "Priya" }, by: leo, at: 50 } }); index("Map");
  await open();
  const scope = must(activeTeamScope.value), at = (key: string) => ({ scope, appId: "dev.mini.canvas", key, title: key }), box = document.createElement("div");
  await act(async () => { render(h("div", {}, h(StatusHint, { scope, item: at("Plan"), people: [leo] }), h(StatusHint, { scope, item: at("Map"), people: [leo] })), box); });
  const [plan, map] = [...box.querySelectorAll(".idisc-says")].map((x) => x.textContent);
  expect(plan).toMatch(/^Leo says: Back on Friday.*\. Priya has Plan\.$/);
  expect(map).not.toContain("has");
  expect(discussionTitle("dev.mini.canvas", "Plan")).toBe("comments:dev.mini.canvas:Plan");
  act(() => { render(null, box); });
});
