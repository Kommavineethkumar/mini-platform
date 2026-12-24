// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmHost, ToastHost } from "./kitx";
import { clearPortalGetCache, setAccount } from "./portal";
import { SnapshotSheet } from "./sections/Shared";

const w = vi.hoisted(() => ({ context: {} as Record<string, string>, instance: "v1", send: vi.fn(), copied: [] as string[], fail: false, snap: {} as Record<string, unknown>, content: "" }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", role: "member", nav: { params: {} }, me: { user: { id: "me" } }, nameOf: () => "Someone",
  org: { id: "o1", role: "member", workspaces: [{ id: "design", name: "Design", role: "member", projects: [{ id: "launch", name: "Launch", role: "member" }] }, { id: "ops", name: "Ops", role: "member", projects: [] }] },
}), useLive: () => {} }));
vi.mock("@mini/sdk", async (orig) => ({
  ...(await orig<typeof import("@mini/sdk")>()),
  mini: {
    get context() { return w.context; }, get view() { return { id: "main", instance: w.instance }; },
    request: async () => { if (w.fail) throw { code: "not_found", status: 404, message: "Gone." }; return { snapshot: { id: "snap_1", title: "Launch message", kind: "note", orgId: "o1", createdBy: { id: "sara", name: "Sara Lind" }, createdAt: Date.now(), ...w.snap }, content: w.content }; },
    intents: { send: w.send }, portal: { request: async () => ({}) }, ui: {}, onActive: () => () => {},
  },
}));

const root = document.createElement("div");
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const find = (label: string) => buttons().find((b) => b.textContent?.trim().startsWith(label));
const press = async (label: string) => { const b = find(label); if (!b) throw new Error(`missing ${label}`); await act(async () => { b.click(); }); };
const said = (text: string) => vi.waitFor(() => expect(root.textContent).toContain(text));
const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((b) => b.querySelector(".t")?.firstChild?.textContent);
async function open(snap: Record<string, unknown> = {}, content = "Say hello.") {
  w.snap = snap; w.content = content;
  await act(async () => { render(<><SnapshotSheet id="snap_1" onOpen={() => {}} onClose={() => {}} onDelete={async () => false} /><ConfirmHost /><ToastHost /></>, root); });
  await vi.waitFor(() => expect(find("Use in…") ?? root.querySelector('[role="alert"], .portal-error') ?? (w.fail || undefined)).toBeTruthy());
}
beforeEach(() => {
  document.body.append(root); setAccount("acct"); w.context = { account: "acct", org: "o1", workspace: "acct/design" }; w.instance = "v1"; w.fail = false; w.copied = [];
  w.send.mockReset().mockResolvedValue({ ok: true, status: "ok", handler: "dev.mini.teamboard/teamboard.task.create.v1" });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { w.copied.push(t); } } });
});
afterEach(() => { render(null, root); root.remove(); clearPortalGetCache(); setAccount(""); });

it("offers every use in one menu, and adds a task once however often it is pressed", async () => {
  let answer: (v: unknown) => void = () => {};
  w.send.mockReturnValue(new Promise((r) => { answer = r; }));
  await open();
  await press("Use in…");
  expect(items()).toEqual(["Add as a task", "Add to a task…", "Save to my notes", "Ask the Agent about it", "Copy as text"]);
  const add = find("Add as a task");
  expect(add?.textContent).toContain("On the Design board");
  await act(async () => { add?.click(); add?.click(); });
  await press("Use in…");
  expect(items()).toEqual([]);
  expect(w.send).toHaveBeenCalledTimes(1);
  expect(w.send.mock.calls[0]?.[0]).toMatchObject({ intent: "create.task", data: { title: "Launch message", notes: expect.stringContaining("shared by Sara Lind") } });
  await act(async () => { answer({ ok: true, status: "ok", handler: "dev.mini.teamboard/teamboard.task.create.v1" }); });
  await said("Added to the Design board.");
  expect(find("Use in…")?.getAttribute("aria-busy")).toBeNull();
});

it("puts a link on a task that is there, with only the title and the way back, and says who sees it", async () => {
  let answer: (v: unknown) => void = () => {};
  w.send.mockReturnValue(new Promise((r) => { answer = r; }));
  await open({}, "password: hunter2");
  await press("Use in…");
  const add = find("Add to a task…");
  expect(add?.textContent).toContain("A link only you will see");
  await act(async () => { add?.click(); add?.click(); });
  expect(w.send.mock.calls).toEqual([[{ intent: "task.link", data: { title: "Launch message", back: { view: "main", params: { section: "shared", page: "snap_1" } } } }]]);
  await act(async () => { answer({ ok: true, status: "opened", handler: "dev.mini.teamboard/view:main" }); });
  await said("Choose the task in Board.");
  w.send.mockResolvedValueOnce({ ok: false, status: "none", handler: null }).mockRejectedValueOnce(new Error("timeout"));
  await press("Use in…"); await press("Add to a task…");
  expect(root.textContent).not.toMatch(/Choose the task|No app here/);
  await press("Use in…"); await press("Add to a task…");
  await said("Board could not be opened. Try again.");
  expect(root.textContent).not.toContain("timeout");
});

it("links from any board of the organisation, and not once another one is in front", async () => {
  w.context = { account: "acct", org: "o1", workspace: "acct/ops" };
  await open({ projectId: "launch" });
  await press("Use in…");
  expect(items()).not.toContain("Add as a task");
  expect(items()).toContain("Add to a task…");
  w.context = { account: "acct", org: "o2", workspace: "acct/else" };
  await press("Add to a task…");
  await said("To add it to a task, open a workspace of this organisation first.");
  await press("Use in…");
  expect(items()).not.toContain("Add to a task…");
  expect(w.send).not.toHaveBeenCalled();
});

it("sends a note and a question with their own intents, and says so when no app takes them", async () => {
  w.send.mockResolvedValueOnce({ ok: false, status: "none", handler: null }).mockRejectedValueOnce(new Error("timeout"));
  await open();
  await press("Use in…"); await press("Save to my notes");
  await said("No app here can take this. Install Notes to keep it.");
  await press("Use in…"); await press("Ask the Agent about it");
  await said("The Agent could not be opened. Try again.");
  expect(w.send.mock.calls.map(([r]) => r.intent)).toEqual(["create.note", "ask.agent"]);
});

it("copies readable text, and keeps the raw data at the end of the menu", async () => {
  const raw = JSON.stringify({ items: [{ title: "One" }, { title: "Two" }] });
  await open({ kind: "dashboard" }, raw);
  await press("Use in…");
  expect(items().at(-1)).toBe("Copy raw data");
  await press("Copy as text");
  await press("Use in…"); await press("Copy raw data");
  expect(w.copied).toEqual(["- One\n- Two", raw]);
  expect(w.send).not.toHaveBeenCalled();
});

it("leaves the task out where it would land on another board, and says why", async () => {
  await open({ projectId: "launch" });
  await press("Use in…");
  expect(items()).not.toContain("Add as a task");
  expect(items()).toContain("Save to my notes");
  expect(document.querySelector('[role="menu"]')?.textContent).toContain("To add it as a task, open the project Launch first.");
});

it("offers only a copy in a pane of another workspace", async () => {
  w.instance = "v1~other";
  await open();
  await press("Use in…");
  expect(items()).toEqual(["Copy as text"]);
  expect(document.querySelector('[role="menu"]')?.textContent).toContain("open its workspace first");
});

it("asks first when more people see the board, and sends nothing if the person moved on or said no", async () => {
  w.context = { ...w.context, project: "launch" };
  await open({ workspaceId: "design" });
  await press("Use in…"); await press("Add as a task");
  expect(document.body.textContent).toContain("Everyone on the Launch board will see it.");
  await press("Cancel");
  expect(w.send).not.toHaveBeenCalled();
  await press("Use in…"); await press("Add as a task");
  w.context = { account: "acct", org: "o1", workspace: "acct/ops" };
  await press("Add task");
  await said("nothing was sent");
  expect(w.send).not.toHaveBeenCalled();
  w.context = { account: "acct", org: "o1", workspace: "acct/design", project: "launch" };
  await press("Use in…"); await press("Add as a task"); await press("Add task");
  expect(w.send).toHaveBeenCalledTimes(1);
});

it("hands on nothing that looks like a password", async () => {
  await open({}, "password: hunter2");
  await press("Use in…"); await press("Add as a task");
  await said("looks like it holds a password or a key");
  expect(w.send).not.toHaveBeenCalled();
});

it("draws a teammate's words as text, and offers nothing for an item that cannot be read", async () => {
  await open({ title: "<img src=x>" });
  expect(root.querySelector("img")).toBeNull();
  render(null, root); clearPortalGetCache();
  w.fail = true;
  await open();
  await said("This snapshot is gone");
  expect(find("Use in…")).toBeUndefined();
});
