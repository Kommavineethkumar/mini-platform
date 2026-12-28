// @vitest-environment happy-dom
// Who is away is said where a task is given to somebody: in the task's own assignee list, under the one chosen, and in "Hand
// over with a note", with whoever covers one press away. It needs no switch; nothing is asked of Schedule for a finished task.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, call: vi.fn() }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: {
  on: () => () => {}, onActive: () => () => {}, visible: true, portal: { request: vi.fn() }, get settings() { return sdk.settings; }, call: sdk.call,
  cap: async () => ({ actions: [{ id: "schedule.events.list.v1" }] }),
  context: { account: "acct", org: "acct/org_1", workspace: "acct/w1" }, ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
} }));
import { TaskSheet } from "../src/TaskSheet";
import { dayString } from "../src/core";
import { addDays } from "../src/plan";
import type { BoardData, Task } from "../src/core";
import { boardApi, type PortalClient } from "../src/portal";
import { forgetAway } from "../src/useAway";

const today = dayString(new Date()), day = (n: number) => addDays(today, n);
const people = [["a", "Asha"], ["b", "Ben"], ["c", "Cy"]].map(([id, name]) => ({ id: id as string, name: name as string, email: `${id}@x.test`, role: "member" }));
const task = (o: Partial<Task> = {}): Task => ({
  id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Release page", notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null,
  due: day(3), labels: [], fields: {}, createdBy: { id: "a", name: "Asha" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, assignedBy: null, ...o,
});
const root = document.createElement("div");
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r)); }); };
/** What was asked of the Portal that changes something. */
let calls: { mock: { calls: unknown[][] } } = { mock: { calls: [] } };
const changed = () => calls.mock.calls.filter(([method]) => method !== "GET");
const open = async (t: Task, write = true) => {
  const request = vi.fn(async (_m: string, path: string) => (path.endsWith("/comments") ? { comments: [] } : path.endsWith("/bots/members") ? { bots: [] } : {}));
  calls = request as never;
  const api = boardApi({ request: request as unknown as PortalClient["request"] }, { account: "acct", org: "org_1", workspace: "w1" });
  const data: BoardData = { board: { id: "b1", workspaceId: "w1", workspace: { id: "w1", name: "Studio" }, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [t], people, can: { write, delete: false, columns: false } };
  await act(async () => { render(<TaskSheet key={`${t.id}${write}`} task={t} data={data} meId="a" api={api} today={today} agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root); });
  await settle();
};
const press = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.click(); }); await settle(); };
const list = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button.mini-listbox")].find((b) => b.getAttribute("aria-label")?.startsWith(label));
const offered = () => [...document.querySelectorAll('[role="option"]')].map((o) => [o.querySelector(".t")?.textContent, o.querySelector(".mini-opt-sub")?.textContent ?? ""]).filter(([n]) => /Asha|Ben|Cy/.test(n ?? ""));
const under = () => list("Assignee")?.closest(".stack")?.querySelector('[role="status"]')?.textContent;

beforeEach(() => {
  document.body.append(root); forgetAway(); sdk.settings = {};
  sdk.call.mockReset(); sdk.call.mockResolvedValue({ events: [], away: [{ person: "Ben", from: day(2), to: day(5), cover: "Cy" }, { person: "Cy", from: day(9), to: day(10) }], truncated: false });
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("says in the assignee list who is away when the task is due, and in full under the one chosen", async () => {
  await open(task());
  expect(under()).toBe("");
  await press(list("Assignee"));
  expect(offered()).toEqual([["Asha (you)", ""], ["Ben", "Away when it is due"], ["Cy", expect.stringMatching(/^Away .+ to .+$/)]]);
  await press([...document.querySelectorAll('[role="option"]')].find((o) => o.querySelector(".t")?.textContent === "Ben"));
  expect(under()).toMatch(/^Away .+ to .+\. Cy covers\.$/);
});

it("asks Schedule once for the next sheet too, and says nothing of who is away on other days", async () => {
  await open(task({ assignee: "user:c" as Task["assignee"], assigneeLabel: "Cy" }));
  expect(under()).toBe("");
  await open(task({ id: "t2", assignee: "user:b" as Task["assignee"], assigneeLabel: "Ben" }), false);
  expect(under()).toMatch(/Cy covers\.$/); // a reader who cannot change it is told as well
  expect(sdk.call).toHaveBeenCalledTimes(1);
});

it("asks again when Schedule was not opened here yet, and so knows nobody's days", async () => {
  sdk.call.mockResolvedValueOnce({ events: [], away: [], unopened: true });
  await open(task({ assignee: "user:b" as Task["assignee"], assigneeLabel: "Ben" }));
  expect(under()).toBe("");
  act(() => render(null, root));
  await open(task({ assignee: "user:b" as Task["assignee"], assigneeLabel: "Ben" }));
  expect(under()).toMatch(/^Away .+\. Cy covers\.$/);
});

it("says it in Hand over with a note", async () => {
  await open(task({ assignee: "user:a" as Task["assignee"], assigneeLabel: "Asha" }));
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Hand over with a note"));
  await press(document.querySelector(".ho-form .mini-listbox"));
  expect(offered()[0]).toEqual(["Ben", "Away when it is due"]);
  await press(document.querySelector('[role="option"]'));
  expect(document.querySelector(".ho-form")?.textContent).toMatch(/Away .+ to .+\. Cy covers\./);
});

const instead = () => document.querySelector<HTMLButtonElement>('button[aria-label="Choose Cy, who covers for Ben"]');
it("offers the one who covers in one press, in the sheet and in Hand over with a note, and gives nothing by itself", async () => {
  await open(task({ assignee: "user:b" as Task["assignee"], assigneeLabel: "Ben" }));
  expect(instead()?.textContent).toBe("Choose Cy instead");
  await press(instead());
  expect([list("Assignee")?.textContent, instead(), under(), document.activeElement]).toEqual([expect.stringContaining("Cy"), null, "", list("Assignee")]);
  expect(changed()).toEqual([]);

  await open(task({ id: "t2", assignee: "user:a" as Task["assignee"], assigneeLabel: "Asha" }));
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Hand over with a note"));
  await press(document.querySelector(".ho-form .mini-listbox"));
  await press(document.querySelector('[role="option"]'));
  await press(instead());
  expect([document.querySelector(".ho-form .mini-listbox")?.textContent, instead()]).toEqual([expect.stringContaining("Cy"), null]);
  expect(changed()).toEqual([]);
});

it("offers nobody who is away as well, who is the one choosing, or to a reader who cannot change it", async () => {
  const ben = task({ assignee: "user:b" as Task["assignee"], assigneeLabel: "Ben" }), away = (cover: string, more: object[] = []) => { forgetAway(); sdk.call.mockResolvedValue({ events: [], away: [{ person: "Ben", from: day(2), to: day(5), cover }, ...more], truncated: false }); };
  await open(ben, false);
  expect([under(), instead()]).toEqual([expect.stringMatching(/Cy covers\.$/), null]);
  away("Cy", [{ person: "Cy", from: day(3), to: day(3) }]); await open({ ...ben, id: "t2" });
  expect([under(), instead()]).toEqual([expect.stringMatching(/Cy covers\.$/), null]);
  away("Asha"); await open({ ...ben, id: "t3" });
  expect([under(), document.querySelector('button[aria-label^="Choose Asha"]')]).toEqual([expect.stringMatching(/Asha covers\.$/), null]);
});

it("asks nothing and says nothing for a finished task, or when Schedule refuses", async () => {
  await open(task({ id: "t3", column: "done", assignee: "user:b" as Task["assignee"], assigneeLabel: "Ben" }));
  expect([under(), sdk.call.mock.calls.length]).toEqual(["", 0]);
  sdk.call.mockRejectedValue(new Error("refused"));
  await open(task({ id: "t4", assignee: "user:b" as Task["assignee"], assigneeLabel: "Ben" }));
  expect(under()).toBe("");
});
