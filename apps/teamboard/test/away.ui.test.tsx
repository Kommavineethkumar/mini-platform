// @vitest-environment happy-dom
// Who is away, on Board: the word beside a name where work is handed out, and the one line in a task that is due while its assignee is away.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readWhoAway } from "@mini/kit";

const h = vi.hoisted(() => ({ actions: [] as { id: string }[], people: [] as unknown[], asked: [] as unknown[] }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: {
  on: () => () => {}, onActive: () => () => {}, visible: true, portal: { request: vi.fn() }, settings: {}, view: { id: "main", params: undefined },
  cap: async (_c: string, op: string) => (op === "list" ? { actions: h.actions } : {}), call: async () => ({}),
  invoke: async (action: string, input: unknown) => { h.asked.push([action, input]); return action === "schedule.away.list.v1" ? { status: "ok", output: { people: h.people } } : { status: "error" }; },
  context: { account: "acct", org: "acct/org_1", workspace: "acct/w1" }, ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
} }));
import { awayDays, awaySaid, awaySub } from "../src/awayWords";
import { TaskSheet } from "../src/TaskSheet";
import type { BoardData, Task } from "../src/core";
import { boardApi } from "../src/portal";

/** Thursday 24 December 2026. */
const TODAY = "2026-12-24", LATER = { id: "a", name: "Asha", from: "2026-12-28", to: "2026-12-30" }, NOW = { id: "c", name: "Cy", from: "2026-12-23", to: "2026-12-25" };

describe("the words", () => {
  const who = readWhoAway({ people: [LATER, NOW, { id: "far", name: "F", from: "2027-01-11", to: "2027-01-15" }] });
  it("beside a name: back on a weekday when away now, the days when it is soon or when the task is due, else nothing", () => {
    expect([awaySub(who, "c", TODAY), awaySub(who, "a", TODAY), awaySub(who, "far", TODAY), awaySub(who, "ben", TODAY)]).toEqual(["Away, back Mon", "Away Mon to Wed", undefined, undefined]);
    expect(awaySub(who, "far", TODAY, "2027-01-12")).toBe("Away Mon, Jan 11 to Fri, Jan 15");
  });
  it("in the task: only when the due date is one of those days and still ahead", () => {
    expect(awaySaid(who, "c", "me", TODAY, "2026-12-25")).toBe("is away until Mon, after this is due");
    expect(awaySaid(who, "a", "me", TODAY, "2026-12-29")).toBe("is away Mon to Wed, when this is due");
    expect(awaySaid(who, "a", "a", TODAY, "2026-12-29")).toBe("are away Mon to Wed, when this is due");
    expect(awaySaid(readWhoAway({ people: [{ ...LATER, to: "2026-12-28" }] }), "a", "me", TODAY, "2026-12-28")).toBe("is away that day");
    for (const [id, due] of [["a", "2026-12-31"], ["a", ""], ["c", "2026-12-23"], [null, "2026-12-29"]] as const) expect(awaySaid(who, id, "me", TODAY, due)).toBeNull();
  });
  it("asks for a month from today, and for a due date after it", () => {
    expect(awayDays(TODAY, "2026-12-29")).toEqual([{ from: TODAY, to: "2027-01-23" }]);
    expect(awayDays(TODAY, "2027-03-01")).toEqual([{ from: TODAY, to: "2027-01-23" }, { from: "2027-03-01", to: "2027-03-01" }]);
  });
});

describe("in an open task", () => {
  const root = document.createElement("div");
  const person = (id: string, name: string) => ({ id, name, email: `${id}@x.test`, role: "member" });
  const people = [person("a", "Asha"), person("b", "Ben"), person("c", "Cy")];
  const task = (o: Partial<Task>): Task => ({ id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Release page", notes: "", column: "todo", order: 0, assignee: "user:a" as Task["assignee"], assigneeLabel: "Asha",
    due: "2026-12-29", labels: [], fields: {}, createdBy: { id: "b", name: "Ben" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, assignedBy: null, ...o });
  const settle = () => new Promise<void>((r) => { setTimeout(r); });
  const open = async (o: Partial<Task> = {}, personal = false) => {
    const data = { board: { id: "b1", workspaceId: "w1", workspace: { id: "w1", name: "Studio" }, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], ...(personal ? { personal } : {}) },
      tasks: [task(o)], people, can: { write: true, delete: false, columns: false } } as unknown as BoardData;
    const api = boardApi({ request: (async (_m: string, path: string) => (path.endsWith("/comments") ? { comments: [] } : path.endsWith("/members") ? { bots: [] } : {})) as never }, { account: "acct", org: "org_1", workspace: "w1" });
    await act(async () => { render(<TaskSheet task={task(o)} data={data} meId="b" api={api} today={TODAY} agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root); });
    await act(settle); await act(settle);
  };
  const line = () => document.querySelector(".due-cell .meet-due")?.textContent ?? "";
  const press = (b: HTMLElement | null | undefined) => act(async () => { if (!b) throw new Error("nothing to press"); b.click(); await settle(); });
  const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(name));
  const rows = () => [...document.querySelectorAll('[role="option"]')].map((r) => [r.querySelector(".t")?.textContent, r.querySelector(".mini-opt-sub")?.textContent]);
  beforeEach(() => { document.body.append(root); h.actions = [{ id: "schedule.away.list.v1" }]; h.people = [LATER, NOW]; h.asked = []; });
  afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

  it("says it by the due date and in the list of people, and follows the date and the person as they are changed", async () => {
    await open();
    expect(line()).toBe("Asha is away Mon to Wed, when this is due");
    await press(button("Assignee"));
    expect(rows().slice(1, 4)).toEqual([["Asha", "Away Mon to Wed"], ["Ben (you)", undefined], ["Cy", "Away, back Mon"]]);
    await press([...document.querySelectorAll<HTMLElement>('[role="option"]')].find((r) => r.textContent?.startsWith("Ben")));
    expect(line()).toBe("");
  });
  it("says it in Hand over too, and still once the person is chosen", async () => {
    await open({ assignee: "user:b" as Task["assignee"], assigneeLabel: "Ben" });
    await press(button("Hand over with a note"));
    await press([...document.querySelectorAll<HTMLElement>(".ho-form button")].find((b) => b.getAttribute("aria-haspopup") === "listbox"));
    expect(rows()).toEqual([["Asha", "Away Mon to Wed"], ["Cy", "Away, back Mon"]]);
    await press(document.querySelector<HTMLElement>('[role="option"]'));
    expect(document.querySelector(".ho-form .hint")?.textContent).toBe("Asha is away Mon to Wed.");
  });
  it("asks nothing on a personal board or for a done task, and looks as before without Schedule", async () => {
    const asks = () => h.asked.filter((a) => (a as unknown[])[0] === "schedule.away.list.v1").length;
    await open({}, true);
    expect(asks()).toBe(0);
    await act(async () => { render(null, root); });
    await open({ column: "done" });
    expect(asks()).toBe(0);
    await act(async () => { render(null, root); });
    h.actions = [];
    await open();
    expect([asks(), line()]).toEqual([0, ""]);
    await press(button("Assignee"));
    expect(rows().every(([, sub]) => sub === undefined)).toBe(true);
  });
});
