// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { Template } from "./types";

const world = vi.hoisted(() => ({ save: vi.fn(), remove: vi.fn(), confirm: vi.fn(), toast: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({ org: { id: "org/fixture", name: "Fixture" } }) }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()), getAccount: () => "fixture", putTemplate: world.save, deleteTemplate: world.remove,
}));
vi.mock("./kitx", async (orig) => ({
  ...(await orig<typeof import("./kitx")>()), confirmDialog: world.confirm, toast: world.toast,
}));

const { TemplateEditor } = await import("./sections/Catalog");
const root = document.createElement("div");
document.body.append(root);
afterEach(async () => { await act(() => render(null, root)); vi.resetAllMocks(); });
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === text)!;
const paint = (target = "org") => {
  const existing = { id: `template-${target}`, items: [{ packageId: "dev.fixture.notes", required: true }] } as Template;
  return act(() => render(h(TemplateEditor, {
    target, targetName: target === "org" ? "Fixture (everyone)" : "Pilot",
    existing, catalog: [{ id: "dev.fixture.notes", name: "Notes" }], onSaved: async () => {},
  }), root));
};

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
    expect(world.save).toHaveBeenCalledExactlyOnceWith("template-org", expect.objectContaining({ items: [] }));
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
    expect(world.toast).not.toHaveBeenCalled();
    expect(button("Delete").disabled).toBe(false);
  } finally { answer(false); }
});
