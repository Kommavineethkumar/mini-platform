// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { EventDialog, type EventDialogProps } from "../src/EventDialog";
import { newDraft } from "../src/form";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => act(() => render(null, root)));
const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
const title = () => root.querySelector<HTMLInputElement>('input[placeholder="What is it?"]')!;
const gate = () => {
  let resolve!: () => void, reject!: (error: Error) => void;
  const pending = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { pending, resolve, reject };
};
const show = (props: Partial<EventDialogProps>, key = "test") => act(() => render(<EventDialog key={key}
  mode="new" initial={{ ...newDraft(new Date(2026, 11, 8, 10).getTime()), title:"Fixture session" }}
  host={{ id:"fixture", name:"Test host" }} known={[]} audienceOf={v => v === "me" ? "Only you" : "Everyone in fixture workspace"}
  chooseVisibility readOnly={false} hour12={false} onSave={async () => {}} onClose={() => {}} {...props} />, root));

it("submits one event for Enter and a quick button click without unlocking the audience", async () => {
  const save = gate();
  const onSave = vi.fn(() => save.pending);
  const onClose = vi.fn();
  await show({ onSave, onClose });
  const submit = button("Create event");
  try {
    await act(() => {
      title().dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", bubbles:true }));
      submit.click();
    });
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title:"Fixture session" }), "everyone");
    expect(title().closest("fieldset")?.disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  } finally { await act(async () => { save.resolve(); }); }
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("does not repeat an occurrence delete or close a replacement dialog after a late reply", async () => {
  const deletion = gate();
  const onDelete = vi.fn(() => deletion.pending);
  const oldClose = vi.fn(), newClose = vi.fn();
  await show({ mode:"edit", initial:{ ...newDraft(new Date(2026, 11, 8, 10).getTime()), title:"Weekly review", repeat:"weekly" },
    onDelete, onClose:oldClose });
  await act(() => button("Delete").click());
  const remove = button("This one");
  try {
    await act(() => { remove.click(); remove.click(); });
    expect(onDelete).toHaveBeenCalledExactlyOnceWith("one");
    await show({ onClose:newClose }, "next");
  } finally { await act(async () => { deletion.resolve(); }); }
  expect(oldClose).not.toHaveBeenCalled();
  expect(newClose).not.toHaveBeenCalled();
  expect(button("Create event")).toBeTruthy();
});

it("keeps the original event and audience when its reply cannot be confirmed", async () => {
  const save = gate();
  const onSave = vi.fn(() => save.pending);
  const onClose = vi.fn();
  await show({ onSave, onClose });
  await act(() => button("Only me").click());
  await act(() => button("Create event").click());
  await act(async () => { save.reject(new Error("Reply missing.")); });
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title:"Fixture session" }), "me");
  expect(onClose).not.toHaveBeenCalled();
  expect(title().value).toBe("Fixture session");
  expect(root.textContent).toContain("Check the schedule before trying again.");
  expect(title().closest("fieldset")?.disabled).toBe(false);
});
