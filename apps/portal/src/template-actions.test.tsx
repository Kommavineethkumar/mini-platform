// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { Template } from "./types";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

const world = vi.hoisted(() => ({ save: vi.fn(), remove: vi.fn(), guardedSave: vi.fn(), guardedRemove: vi.fn(), confirm: vi.fn(), toast: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({ org: { id: "org/fixture", name: "Fixture" } }) }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()), getAccount: () => "fixture", putTemplate: world.save, deleteTemplate: world.remove,
  putReviewedTemplate: world.guardedSave, deleteReviewedTemplate: world.guardedRemove,
}));
vi.mock("./kitx", async (orig) => ({
  ...(await orig<typeof import("./kitx")>()), confirmDialog: world.confirm, toast: world.toast,
}));

const { TemplateEditor } = await import("./sections/Catalog");
const root = document.createElement("div");
document.body.append(root);
afterEach(async () => { await act(() => render(null, root)); vi.resetAllMocks(); });
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === text)!;
const show = (target = "org", updatedAt: number | null = 17, savedRequired = true, onSaved = async () => {}) => {
  const existing = { id: `template-${target}`, updatedAt: updatedAt ?? undefined, items: [{ packageId: "dev.fixture.notes", required: savedRequired }] } as Template;
  render(h(TemplateEditor, {
    target, targetName: target === "org" ? "Fixture (everyone)" : "Pilot",
    existing, catalog: [{ id: "dev.fixture.notes", name: "Notes" }], onSaved,
  }), root);
};
const paint = (...args: Parameters<typeof show>) => act(() => show(...args));

it("adds the latest Catalog app once when a team template selection changes before repaint", async () => {
  const catalog = [{ id: "dev.fixture.reader", name: "Reader" }, { id: "dev.fixture.files", name: "Files" }];
  const existing = { id: "template-org", updatedAt: 17, items: [] } as unknown as Template;
  await act(() => render(h(TemplateEditor, { target: "org", targetName: "Fixture", existing, catalog, onSaved: async () => {} }), root));
  const menu = root.querySelector("select") as HTMLSelectElement;
  const choose = (value: string) => { menu.value = value; menu.dispatchEvent(new Event("change", { bubbles: true })); };
  await act(() => choose(must(catalog[0]).id));
  const add = button("Add");
  await act(() => { choose(must(catalog[1]).id); add.click(); add.click(); });
  const preview = root.querySelector('[aria-label="App settings for new members"]');
  expect(preview?.textContent).toContain("Files");
  expect(preview?.textContent).not.toContain("Reader");
  expect(preview?.querySelectorAll("li")).toHaveLength(1);
  await act(async () => button("Save template").click());
  expect(world.guardedSave).toHaveBeenCalledExactlyOnceWith("fixture", "template-org", 17,
    expect.objectContaining({ items: [{ packageId: must(catalog[1]).id, required: false, version: undefined }] }));
});

it("does not save the old requested apps after the onboarding draft changes before repaint", async () => {
  await paint();
  await act(() => button("Suggested").click());
  const save = button("Save template");
  expect(save.disabled).toBe(false);
  await act(async () => { button("Remove").click(); save.click(); });
  expect(world.guardedSave).not.toHaveBeenCalled();
  expect(root.textContent).toContain("This template has no apps.");
  await act(async () => button("Save template").click());
  expect(world.guardedSave).toHaveBeenCalledExactlyOnceWith("fixture", "template-org", 17, expect.objectContaining({ items: [] }));
});

it("does not start a Save while the exact Catalog template Delete is being reviewed", async () => {
  let answer!: (ok: boolean) => void;
  const review = new Promise<boolean>(resolve => { answer = resolve; });
  world.confirm.mockReturnValueOnce(review);
  try {
    await paint();
    await act(() => button("Remove").click());
    const save = button("Save template");
    await act(() => { button("Delete").click(); save.click(); });
    expect(world.confirm).toHaveBeenCalledTimes(1);
    expect(world.save).not.toHaveBeenCalled();
    expect(world.remove).not.toHaveBeenCalled();
    expect(save.disabled).toBe(true);
    await act(async () => { answer(false); await review; });
    expect(button("Save template").disabled).toBe(false);
    await act(async () => { button("Save template").click(); });
    expect(world.guardedSave).toHaveBeenCalledExactlyOnceWith("fixture", "template-org", 17, expect.objectContaining({ items: [] }));
    expect(world.save).not.toHaveBeenCalled();
    expect(world.remove).not.toHaveBeenCalled();
  } finally { answer(false); }
});

it("drops a queued Delete confirmation after switching Catalog template targets", async () => {
  let answer!: (ok: boolean) => void;
  const review = new Promise<boolean>(resolve => { answer = resolve; });
  world.confirm.mockReturnValueOnce(review);
  try {
    await paint();
    await act(() => button("Delete").click());
    await paint("ws-pilot");
    await act(async () => { answer(true); await review; });
    expect(world.remove).not.toHaveBeenCalled();
    expect(world.guardedRemove).not.toHaveBeenCalled();
    expect(world.toast).not.toHaveBeenCalled();
    expect(button("Delete").disabled).toBe(false);
  } finally { answer(false); }
});

it("#3423 describes template removal without promising the workspace will have no defaults", async () => {
  let answer!: (ok: boolean) => void;
  const review = new Promise<boolean>(resolve => { answer = resolve; });
  world.confirm.mockReturnValueOnce(review);
  try {
    await paint("ws-pilot");
    await act(() => button("Delete").click());
    expect(world.confirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      body: "This removes the template for Pilot. Other templates and required listings can still apply. Apps already installed stay.",
    }));
    expect(world.guardedRemove).not.toHaveBeenCalled();
    expect(world.remove).not.toHaveBeenCalled();
    await act(async () => { answer(true); await review; });
    expect(world.guardedRemove).toHaveBeenCalledExactlyOnceWith("fixture", "template-ws-pilot", 17);
    expect(world.remove).not.toHaveBeenCalled();
  } finally { answer(false); }
});

it("uses the reviewed revision for a Catalog template Delete", async () => {
  world.confirm.mockResolvedValue(true);
  await paint();
  await act(async () => { button("Delete").click(); });
  expect(world.guardedRemove).toHaveBeenCalledExactlyOnceWith("fixture", "template-org", 17);
  expect(world.remove).not.toHaveBeenCalled();
});

it("keeps the editor usable but never writes an existing template without a review revision", async () => {
  await paint("org", null);
  await act(() => button("Remove").click());
  expect(button("Save template").disabled).toBe(true);
  expect(button("Delete").disabled).toBe(true);
  expect(root.textContent).toContain("does not expose a review revision");
  expect(world.save).not.toHaveBeenCalled();
  expect(world.guardedSave).not.toHaveBeenCalled();
});

it.each(["conflict", "not_found"] as const)("keeps an edited template and never falls back after %s", async code => {
  const message = code === "conflict" ? "Review its current apps before trying again." : "This Portal does not support guarded template changes.";
  world.guardedSave.mockRejectedValueOnce(Object.assign(new Error(message), { code }));
  await paint();
  await act(() => button("Remove").click());
  await act(async () => { button("Save template").click(); });
  expect(world.toast).toHaveBeenCalledExactlyOnceWith(message, "error");
  expect(root.textContent).toContain("This template has no apps.");
  expect(button("Save template").disabled).toBe(code === "conflict");
  expect(world.guardedSave).toHaveBeenCalledTimes(1);
  expect(world.save).not.toHaveBeenCalled();
  expect(world.remove).not.toHaveBeenCalled();
});


it("keeps the draft through a newer Catalog revision and requires a fresh review", async () => {
  await paint();
  await act(() => button("Remove").click());
  await paint("org", 18, false);
  expect(root.textContent).toContain("This template has no apps.");
  expect(button("Save template").disabled).toBe(true);
  expect(button("Delete").disabled).toBe(true);
  const latest = root.querySelector('[aria-label="Current Portal template"]');
  expect(latest?.textContent).toContain("dev.fixture.notes");
  expect(latest?.textContent).toContain("Suggested");
  await act(() => button("Keep my draft against this revision").click());
  expect(world.guardedSave).not.toHaveBeenCalled();
  expect(root.textContent).toContain("This template has no apps.");
  expect(button("Save template").disabled).toBe(false);
  await act(async () => { button("Save template").click(); });
  expect(world.guardedSave).toHaveBeenCalledExactlyOnceWith("fixture", "template-org", 18, expect.objectContaining({ items: [] }));
});

it("does not submit a Delete held across a newer revision arriving in the same target", async () => {
  let answer!: (ok: boolean) => void;
  const review = new Promise<boolean>(resolve => { answer = resolve; });
  world.confirm.mockReturnValueOnce(review);
  try {
    await paint();
    await act(() => button("Delete").click());
    await paint("org", 18, false);
    await act(async () => { answer(true); await review; });
    expect(world.guardedRemove).not.toHaveBeenCalled();
    expect(world.remove).not.toHaveBeenCalled();
  } finally { answer(false); }
});


it("refreshes a conflicting Catalog template without retrying the write", async () => {
  let nextStamp = 17;
  const reload = vi.fn(async () => { show("org", nextStamp, nextStamp === 17, reload); });
  world.guardedSave.mockRejectedValueOnce(Object.assign(new Error("This template changed."), { code: "conflict", status: 409 }));
  await paint("org", 17, true, reload);
  await act(() => button("Remove").click());
  await act(async () => { button("Save template").click(); });
  expect(button("Save template").disabled).toBe(true);
  expect(button("Delete").disabled).toBe(true);
  const refresh = button("Refresh current template");
  await act(async () => { refresh.click(); refresh.click(); });
  expect(reload).toHaveBeenCalledTimes(1);
  expect(world.guardedSave).toHaveBeenCalledTimes(1);
  expect(button("Save template").disabled).toBe(true);
  expect(button("Keep my draft against this revision")).toBeUndefined();
  await vi.waitFor(() => expect(root.textContent).toContain("Portal has not returned a newer revision"));
  nextStamp = 18;
  await act(async () => { button("Refresh current template").click(); });
  expect(reload).toHaveBeenCalledTimes(2);
  expect(root.textContent).toContain("This template has no apps.");
  expect(world.guardedSave).toHaveBeenCalledTimes(1);
  expect(button("Save template").disabled).toBe(true);
  await vi.waitFor(() => expect(button("Keep my draft against this revision")?.disabled).toBe(false));
  await act(() => button("Keep my draft against this revision").click());
  expect(world.guardedSave).toHaveBeenCalledTimes(1);
  await act(async () => { button("Save template").click(); });
  expect(world.guardedSave.mock.calls.map(call => call[2])).toEqual([17, 18]);
  expect(world.save).not.toHaveBeenCalled();
  expect(world.remove).not.toHaveBeenCalled();
});

it("says what new members get when a template is saved (PTL-36, PTL-49)", async () => {
  world.guardedSave.mockResolvedValue({});
  await paint();
  const suggested = [...root.querySelectorAll<HTMLElement>('[aria-label="Notes availability"] *')].find((b) => b.textContent === "Suggested");
  await act(() => suggested?.click());
  await act(async () => { button("Save template").click(); });
  await vi.waitFor(() => expect(world.toast).toHaveBeenCalledWith("Template saved for Fixture. Suggested: Notes."));
});
