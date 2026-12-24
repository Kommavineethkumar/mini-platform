// @vitest-environment happy-dom
// A workshop's published follow-ups say where they stand on the Board now (WorkshopPanel.tsx, EarlierWorkshopOutcomes.tsx), and are
// listed as they were published when that cannot be read.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({ openView: vi.fn(), cap: vi.fn(), call: vi.fn() }));
vi.mock("@mini/sdk", async (actual) => ({
  ...await actual<typeof import("@mini/sdk")>(),
  mini: { get context() { return { workspace: "ws_1", account: "acc_1", org: "org_1", project: "prj_other" }; }, visible: true, onActive: () => () => {}, ui: { openView: mocks.openView }, cap: mocks.cap, call: mocks.call },
}));
import { useCollabRoom } from "@mini/kit";
import { WorkshopPanel, type WorkshopRoom } from "../src/WorkshopPanel";
import { sessionId, validEntry, WORKSHOP_ROOM, type Person, type Session, type WorkshopEntry } from "../src/workshop";
import { fakeCollab, relay, teamScope } from "./teamNet";

const asha = { id: "usr_asha", name: "Asha" }, ben = { id: "usr_ben", name: "Ben" };
/** A finished workshop of this person's with these follow-ups. */
const published = (id: string, title: string, by: Person, at: number, tasks: { id: string; title: string; assignee: Person }[]): Session => ({
  kind: "workshop", id, title, facilitator: by, stage: "published", opened: { collect: at, vote: at, decide: at, published: at }, voters: 1,
  results: [{ idea: "i1", text: "An idea", author: by, votes: 1 }],
  decision: { idea: "i1", title: `${title} decided`, rationale: "", review: null, followUps: tasks.map((t) => ({ title: t.title, assignee: t.assignee, due: null })) },
  publication: { state: "published", by, at, decisionTask: { id: `${id}-d`, title: `${title} decided` }, tasks },
});
const now = published("aaaaaaaaaaaa", "Now", ben, 2000, [{ id: "tsk_1", title: "Write copy", assignee: ben }, { id: "tsk_2", title: "Ship it", assignee: asha }, { id: "tsk_3", title: "Tell sales", assignee: asha }]);
const before = published("bbbbbbbbbbbb", "Before", asha, 1000, [{ id: "tsk_4", title: "Book a room", assignee: ben }]);

let answer: () => unknown, el: HTMLElement, room: WorkshopRoom;
beforeEach(() => {
  answer = () => ({ board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] }, tasks: [
    // Write copy went on to Asha since it was published.
    { id: "tsk_1", title: "Write copy", columnId: "doing", assignee: "Asha" }, { id: "tsk_2", title: "Ship it", columnId: "done", assignee: "Asha" }, { id: "tsk_4", title: "Book a room", columnId: "todo", assignee: "Ben" },
  ] });
  mocks.openView.mockReset();
  mocks.cap.mockReset().mockResolvedValue({ actions: [{ id: "teamboard.tasks.list.v1" }] });
  mocks.call.mockReset().mockImplementation(async () => answer());
});
afterEach(() => { render(null, el); el.remove(); room.close(); });

function Panel() {
  const state = useCollabRoom<WorkshopEntry, never>(room);
  return <WorkshopPanel room={room} state={state} error={null} me={ben} people={[asha, ben]} kv={undefined} storageWorkspace="ws_1" request={undefined} readScope={() => room.scope} onClose={() => {}} />;
}
const tick = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function open() {
  const net = relay();
  for (const [i, s] of [before, now].entries()) net.room(WORKSHOP_ROOM).entries.set(sessionId(s.facilitator.id), { value: s, seq: i + 1, by: s.facilitator.id });
  room = await fakeCollab(teamScope("member", ben), net).collab.room<WorkshopEntry, never>(WORKSHOP_ROOM, { validate: validEntry, presenceMs: 0, notifySetConfirmation: true });
  el = document.createElement("div");
  document.body.append(el);
  await act(async () => { render(<Panel />, el); });
  await tick();
}
const followUps = () => [...el.querySelectorAll('ul[aria-label="Follow-up tasks"] li')].map((li) => [...li.querySelectorAll(".chat-body, .chat-meta")].map((x) => x.textContent).join(": "));
const button = (name: string) => [...el.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name || b.textContent === name);
const press = async (name: string) => { await act(async () => { button(name)?.click(); }); await tick(); };

it("shows who has each follow-up now, and opens it on the workshop’s own Board", async () => {
  await open();
  expect(followUps()).toEqual(["Write copy: Asha · Doing", "Ship it: Done · Asha", "Tell sales: No longer on this Board"]);
  expect(mocks.call).toHaveBeenCalledTimes(1);
  expect(button("Open “Tell sales” on the Board")).toBeUndefined();
  await press("Open “Write copy” on the Board");
  // Mini shows a project here and the workshop is the workspace's, so the Board opens there.
  expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" }, context: { account: "acc_1", org: "org_1", workspace: "ws_1" } });

  await press("View earlier outcomes");
  await press("Before · Asha");
  const old = el.querySelector('[aria-label="Published decision and follow-ups"]');
  expect(old?.textContent).toContain("Where each follow-up stands now, from the Board.");
  expect(old?.textContent).toContain("Ben · To do");
  expect(mocks.call).toHaveBeenCalledTimes(2);
});

it("keeps the words they were published with when the Board cannot be read or is not installed", async () => {
  answer = () => { throw Object.assign(new Error("no"), { code: "forbidden" }); };
  await open();
  expect(followUps()).toEqual(["Write copy: Ben", "Ship it: Asha", "Tell sales: Asha"]);
  await press("View earlier outcomes");
  await press("Before · Asha");
  expect(el.textContent).toContain("Follow-ups as published, not their current status.");
  render(null, el); room.close();
  mocks.cap.mockResolvedValue({ actions: [] });
  mocks.call.mockClear();
  await open();
  expect(followUps()).toEqual(["Write copy: Ben", "Ship it: Asha", "Tell sales: Asha"]);
  expect(button("Open “Write copy” on the Board")).toBeUndefined();
  expect(mocks.call).not.toHaveBeenCalled();
});
