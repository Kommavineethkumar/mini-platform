// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { NameDialog } from "./sections/dialogs";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
async function mount(onSubmit: (value: { name:string; slug:string }) => Promise<boolean>, onClose = vi.fn()) {
  await act(() => render(h(NameDialog, { title:"New workspace", confirmLabel:"Create workspace", onSubmit, onClose }), root));
  const name = root.querySelector<HTMLInputElement>("input")!;
  await act(() => { name.value = "Design team"; name.dispatchEvent(new Event("input", { bubbles:true })); });
  return { name, onClose };
}

it("keeps the exact workspace name pending and dispatches only once", async () => {
  let finish!: (value: boolean) => void;
  const result = new Promise<boolean>(resolve => { finish = resolve; });
  const submit = vi.fn(() => result);
  const { name, onClose } = await mount(submit);
  try {
    await act(() => {
      name.dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", bubbles:true }));
      button("Create workspace").click();
    });
    expect(submit.mock.calls).toEqual([[{ name:"Design team", slug:"design-team" }]]);
    expect(name.disabled).toBe(true);
    expect(button("Cancel").disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  } finally { await act(async () => { finish(true); await result; }); }
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("keeps the reviewed name when the submit result is unconfirmed", async () => {
  const submit = vi.fn(async () => { throw new Error("Missing reply"); });
  const { name, onClose } = await mount(submit);
  await act(() => button("Create workspace").click());
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("Check the list before trying again"));
  expect(name.value).toBe("Design team");
  expect(name.disabled).toBe(false);
  expect(onClose).not.toHaveBeenCalled();
  expect(submit).toHaveBeenCalledTimes(1);
});
