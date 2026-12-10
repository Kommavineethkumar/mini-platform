// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { BoardSettings } from "../src/BoardSettings";
import type { BoardData } from "../src/core";
import { boardApi, type BoardApi } from "../src/portal";

const sdk = vi.hoisted(() => ({ ui: { toast: vi.fn() } }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: sdk }));

const root = document.createElement("div");
document.body.append(root);
const board = { id: "board", orgId: "org", workspace: { id: "work", name: "Workshop" },
  project: { id: "proj", name: "Release" }, columns: [{ id: "review", name: "Review" }, { id: "done", name: "Done" }],
  fields: [], cardFields: [], reviewWorkflow: { reviewColumn: "review", doneColumn: "done", reviewerId: "ada", revision: "rw1" },
};
const data = (value: BoardData["board"]): BoardData => ({ board: value, tasks: [],
  people: [{ id: "ada", name: "Ada", email: "ada@fixture.test", role: "member" }],
  can: { write: true, delete: true, columns: true, levels: { project: true, org: false, workspace: false } },
});
const control = () => [...root.querySelectorAll("label")].find((label) => label.textContent?.startsWith("Require review of the exact task version"))?.querySelector("input");
const save = () => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save");
const expectControl = () => {
  const input = control();
  if (!input) throw new Error("Missing exact review option");
  return input;
};
function mount(d: BoardData, put = vi.fn<BoardApi["putConfig"]>(async () => ({}))) {
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), putConfig: put };
  const props = { api, today: "2026-12-03", onClose: vi.fn(), onSaved: vi.fn() };
  render(<BoardSettings {...props} data={d} />, root);
  return { put, close: props.onClose, saved: props.onSaved, update: (next: BoardData) => render(<BoardSettings {...props} data={next} />, root) };
}
const check = async () => await act(async () => { expectControl().click(); });
const submit = async () => await act(async () => {
  const button = save();
  expect(button?.disabled).toBe(false);
  button?.click();
});
afterEach(() => render(null, root));

it("opts a project in explicitly on supporting Portal and pins the rule shown", async () => {
  const supported: BoardData["board"] = { ...board, exactReviewVersion: 1 };
  const { put } = mount(data(supported));
  expect(expectControl().checked).toBe(false);
  expect(save()?.disabled).toBe(true);
  await check();
  await submit();
  expect(put).toHaveBeenCalledWith(expect.objectContaining({ level: "project" }), expect.objectContaining({
    reviewWorkflow: { reviewColumn: "review", doneColumn: "done", reviewerId: "ada", requireExactReview: true, expectedRevision: "rw1" },
  }));
});

it("does not show or send the new setting to legacy Portal", async () => {
  const { put } = mount(data(board));
  expect(control()).toBeUndefined();
  expect(save()?.disabled).toBe(true);
  const rename = [...root.querySelectorAll<HTMLInputElement>("input")].find((input) => input.value === "Review");
  if (!rename) throw new Error("Missing review column name");
  rename.value = "Ready to review";
  await act(async () => { rename.dispatchEvent(new Event("input", { bubbles: true })); });
  await submit();
  expect(put.mock.calls[0]?.[1]).not.toHaveProperty("reviewWorkflow");
});

it("does not opt out from a teammate's update unless explicitly unchecked", async () => {
  const supported: BoardData["board"] = { ...board, exactReviewVersion: 1 };
  const { put, update } = mount(data(supported));
  update(data({ ...supported, reviewWorkflow: { ...board.reviewWorkflow, requireExactReview: true, revision: "rw2" } }));
  expect(expectControl().checked).toBe(true);
  expect(save()?.disabled).toBe(true);
  expect(put).not.toHaveBeenCalled();
});

it("explicitly disables exact review without disabling the review workflow", async () => {
  const supported: BoardData["board"] = {
    ...board, exactReviewVersion: 1, reviewWorkflow: { ...board.reviewWorkflow, requireExactReview: true },
  };
  const { put } = mount(data(supported));
  expect(expectControl().checked).toBe(true);
  await check();
  await submit();
  expect(put).toHaveBeenCalledWith(expect.objectContaining({ level: "project" }), expect.objectContaining({
    reviewWorkflow: { reviewColumn: "review", doneColumn: "done", reviewerId: "ada", requireExactReview: false, expectedRevision: "rw1" },
  }));
});

const footerButton = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name) as HTMLButtonElement;

it("saves the reviewed settings once despite a second Save and Cancel before repaint", async () => {
  const { put, close, saved } = mount(data({ ...board, exactReviewVersion: 1 }));
  await check();
  await act(async () => { const commit = save() as HTMLButtonElement; commit.click(); commit.click(); footerButton("Cancel").click(); });
  expect(put).toHaveBeenCalledTimes(1);
  expect(saved).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(root.textContent).not.toContain("Discard your changes?");
});

it("keeps the draft when Keep editing retires the old Discard", async () => {
  const { put, close } = mount(data({ ...board, exactReviewVersion: 1 }));
  await check();
  await act(() => { const staleSave = save() as HTMLButtonElement; footerButton("Cancel").click(); staleSave.click(); });
  await act(() => { const stale = footerButton("Discard"); footerButton("Keep editing").click(); stale.click(); });
  expect(close).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
  expect(expectControl().checked).toBe(true);
  await act(() => footerButton("Cancel").click());
  await act(() => { const discard = footerButton("Discard"); discard.click(); discard.click(); });
  expect(close).toHaveBeenCalledTimes(1);
  expect(put).not.toHaveBeenCalled();
});
