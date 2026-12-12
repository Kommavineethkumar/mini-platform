// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { EventDialog, type EventDialogProps } from "../src/EventDialog";
import { draftOf, newDraft } from "../src/form";
import type { ScheduleEvent } from "../src/model";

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

it("retires a canceled event editor before stale save or submit can fire", async () => {
  const onSave = vi.fn(async () => {});
  const onClose = vi.fn();
  await show({ onSave, onClose });
  const cancel = button("Cancel"), save = button("Create event");
  const form = title().closest("form");
  if (!form) throw new Error("Missing event editor form");
  await act(() => {
    cancel.click(); save.click();
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    cancel.click();
  });
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
  await show({ onSave, onClose }, "fresh-event");
  await act(() => { button("Create event").click(); button("Create event").click(); });
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "Fixture session" }), "everyone");
  expect(onClose).toHaveBeenCalledTimes(2);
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

it("does not save an edited event while deciding whether to delete it", async () => {
  const onSave = vi.fn(async () => {});
  const onDelete = vi.fn(async () => {});
  const onClose = vi.fn();
  await show({ mode: "edit", onSave, onDelete, onClose });
  await act(() => {
    title().value = "Keep this draft";
    title().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const saveButton = button("Save");
  await act(() => {
    button("Delete").click();
    title().form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    saveButton.click();
  });
  expect(onSave).not.toHaveBeenCalled();
  expect(button("Keep it")).toBeTruthy();
  await act(() => {
    title().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    title().form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(onSave).not.toHaveBeenCalled();
  expect(onDelete).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  await act(() => button("Keep it").click());
  expect(title().value).toBe("Keep this draft");
  await act(() => {
    title().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "Keep this draft" }), "everyone");
  expect(onDelete).not.toHaveBeenCalled();
});

it("Escape leaves delete review instead of dropping the draft, and returns focus to editing", async () => {
  const onSave = vi.fn(async () => {});
  const onDelete = vi.fn(async () => {});
  const onClose = vi.fn();
  await show({ mode: "edit", onSave, onDelete, onClose });
  await act(() => {
    title().value = "Unsent revised title";
    title().dispatchEvent(new Event("input", { bubbles: true }));
    button("Delete").click();
  });
  const focusedDuringReview = document.activeElement;
  await act(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(onSave).not.toHaveBeenCalled();
  expect(onDelete).not.toHaveBeenCalled();
  expect(focusedDuringReview?.textContent).toBe("Keep it");
  expect(button("Keep it")).toBeUndefined();
  expect(title().value).toBe("Unsent revised title");
  expect(document.activeElement).toBe(title());
  await act(() => {
    title().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("does not create an event while Enter confirms composed text or is held", async () => {
  const onSave = vi.fn(async () => {});
  await show({ onSave });
  const input = title();
  const enter = (init: KeyboardEventInit = {}, fallback = false) => {
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
    if (fallback) Object.defineProperty(event, "keyCode", { value: 229 });
    input.dispatchEvent(event);
    return event;
  };
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = "設計レビュー";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(enter({ isComposing: true }).defaultPrevented).toBe(false);
    input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    expect(enter({}, true).defaultPrevented).toBe(false);
    expect(enter({ repeat: true }).defaultPrevented).toBe(true);
  });
  expect(onSave).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("設計レビュー");
  await act(() => { expect(enter().defaultPrevented).toBe(true); });
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "設計レビュー" }), "everyone");
});

it("does not create a shared event from the footer before text composition finishes", async () => {
  const onSave = vi.fn(async () => {});
  await show({ onSave });
  const draft = title();
  const compose = (type: string) => draft.dispatchEvent(new CompositionEvent(type, { bubbles: true }));
  const enter = (value: string) => {
    draft.value = value;
    draft.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => {
    compose("compositionstart");
    enter("設計");
    button("Create event").click();
  });
  expect(onSave).not.toHaveBeenCalled();
  await act(() => {
    draft.value = "設計レビュー";
    compose("compositionend");
    button("Create event").click();
  });
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "設計レビュー" }), "everyone");
});

it("creates a Schedule event with finished Notes before the final input event", async () => {
  const onSave = vi.fn(async () => {});
  await show({ onSave });
  const notes = root.querySelector("textarea");
  if (!notes) throw new Error("Missing event notes");
  await act(() => {
    notes.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    notes.value = "確";
    notes.dispatchEvent(new Event("input", { bubbles: true }));
    button("Create event").click();
  });
  expect(onSave).not.toHaveBeenCalled();
  await act(() => {
    notes.value = "確認しました。";
    notes.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    button("Create event").click();
  });
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ notes: "確認しました。" }), "everyone");
});

it("keeps a Schedule event editor open during text composition", async () => {
  const onClose = vi.fn(), onDelete = vi.fn(async () => {});
  await show({ mode: "edit", onClose, onDelete });
  const input = title();
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = "確";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true }));
    button("Cancel").click();
    button("Delete").click();
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(onDelete).not.toHaveBeenCalled();
  expect(button("Save")).toBeTruthy();
  expect(root.textContent).not.toContain("Delete this event for everyone");
  await act(() => {
    input.value = "確認しました。";
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  expect(input.value).toBe("確認しました。");
  await act(() => { button("Cancel").click(); });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("creates only a private event when Only me and Create are clicked before repaint", async () => {
  const onSave = vi.fn<EventDialogProps["onSave"]>(async () => {});
  await show({ onSave, initial: { ...newDraft(new Date(2026, 11, 8, 10).getTime()), title: "Public draft text", live: true } });
  await act(() => {
    const field = title();
    field.value = "Private planning";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    button("Only me").click();
    button("Create event").click();
  });
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "Private planning" }), "me");
  expect(onSave.mock.calls[0]?.[0]).not.toHaveProperty("live");
});

it.each([
  ["none", "Keep it", "Delete", "all"],
  ["weekly", "Keep them", "This one", "one"],
] as const)("keeps the event after cancelling its %s delete review", async (repeat, keep, approve, scope) => {
  const onDelete = vi.fn(async () => {});
  const onClose = vi.fn();
  await show({ mode: "edit", initial: { ...newDraft(new Date(2026, 11, 8, 10).getTime()), title: "Keep my event", repeat }, onDelete, onClose });
  await act(() => button("Delete").click());
  const stale = button(approve);
  await act(() => { button(keep).click(); stale.click(); });
  expect(onDelete).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(title().value).toBe("Keep my event");
  await act(() => button("Delete").click());
  await act(() => button(approve).click());
  expect(onDelete).toHaveBeenCalledExactlyOnceWith(scope);
});

it("saving only the title cannot swap attendees with the same display name", async () => {
  const attendee = { id: "sam-invited", name: "Sam" };
  const other = { id: "sam-other", name: "Sam" };
  const base: ScheduleEvent = {
    title: "Original event", start: new Date(2026, 11, 8, 10).getTime(), end: new Date(2026, 11, 8, 11).getTime(),
    kind: "meeting", host: { id: "fixture", name: "Test host" }, attendees: [attendee],
  };
  const onSave = vi.fn(async () => {});
  await show({ mode: "edit", base, initial: draftOf(base), known: [attendee, other], onSave });
  await act(() => {
    title().value = "Renamed event";
    title().dispatchEvent(new Event("input", { bubbles: true }));
    button("Save").click();
  });
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...base, title: "Renamed event" }, "everyone");
});
