// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { CHOOSE_CONTACT, watchContactPick } from "@mini/kit";
import { EventDialog, type EventDialogProps } from "../src/EventDialog";
import { draftOf, newDraft } from "../src/form";
import type { ScheduleEvent } from "../src/model";
import type { OpenedLinks } from "../src/openLinks";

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

it("gives a viewer a keyboard-readable Notes region for the exact shared event", async () => {
  const text = "Read the checklist.\nDiscuss <b>the first draft</b>.";
  const onSave = vi.fn(async () => {}), onDelete = vi.fn(async () => {});
  await show({ mode: "edit", initial: { ...newDraft(new Date(2030, 2, 9, 10).getTime()), title: "Project review", notes: text },
    sharedEvent: true, readOnly: true, onSave, onDelete });
  const region = root.querySelector<HTMLElement>(".shared-agenda-notes");
  if (!region) throw new Error("Missing shared Notes reading region");
  expect(root.querySelector("textarea")).toBeNull();
  expect(region.textContent).toBe(text);
  expect(region.querySelector("b")).toBeNull();
  expect(region.isContentEditable).toBe(false);
  expect(region.tabIndex).toBe(0);
  expect(document.getElementById(region.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("Notes");
  region.focus();
  expect(document.activeElement).toBe(region);
  expect(button("Save")).toBeUndefined();
  expect(button("Delete")).toBeUndefined();
  await act(() => { region.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(onSave).not.toHaveBeenCalled();
  expect(onDelete).not.toHaveBeenCalled();
});

it("does not replace the private event's editable notes", async () => {
  const text = "Personal note";
  await show({ mode: "edit", initial: { ...newDraft(new Date(2030, 2, 9, 10).getTime()), title: "Personal review", notes: text, visibility: "me" } });
  expect(root.querySelector(".shared-agenda-notes")).toBeNull();
  const field = root.querySelector("textarea");
  expect(field?.value).toBe(text);
  expect(field?.disabled).toBe(false);
  expect(field?.readOnly).toBe(false);
});

it("does not present unsent notes as shared text after a role downgrade", async () => {
  const saved = { ...newDraft(new Date(2030, 2, 9, 10).getTime()), title: "Project review", notes: "Original notes" };
  await show({ mode: "edit", initial: saved, sharedEvent: true });
  const draft = root.querySelector("textarea");
  if (!draft) throw new Error("Missing event notes editor");
  await act(() => { draft.value = "Private unsent notes"; draft.dispatchEvent(new Event("input", { bubbles: true })); });
  await show({ mode: "edit", initial: saved, sharedEvent: true, readOnly: true });
  expect(root.querySelector(".shared-agenda-notes")).toBeNull();
  expect(root.querySelector("textarea")?.value).toBe("Private unsent notes");
  expect(root.querySelector("textarea")?.disabled).toBe(true);
  expect(button("Save")).toBeUndefined();
});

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

it("says a full disk once, without sending the person to look for an event that cannot be there", async () => {
  await show({ onSave: vi.fn(async () => { throw new Error("Mini could not save because the disk is full. Free some space and try again."); }), onClose: vi.fn() });
  await act(async () => { button("Create event").click(); });
  expect(root.textContent).toContain("Free some space and try again.");
  expect(root.textContent).not.toContain("Check the schedule");
  expect(title().value).toBe("Fixture session");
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
  // What was typed is asked about first, whoever can see the event.
  expect(onClose).not.toHaveBeenCalled();
  expect(root.textContent).toContain("Discard unsaved changes to this event?");
  await act(() => { button("Discard draft").click(); });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("keeps what was typed in an Only me event when Escape is pressed, and closes one that was not touched at once", async () => {
  const onClose = vi.fn();
  const initial = { ...newDraft(new Date(2026, 11, 8, 10).getTime(), undefined, "me"), title: "Dentist" };
  const pressEscape = () => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await show({ onClose, initial });
  title().focus();
  await pressEscape();
  expect(onClose).toHaveBeenCalledTimes(1);
  await show({ onClose, initial }, "typed");
  await act(() => { title().focus(); title().value = "Dentist, bring the form"; title().dispatchEvent(new Event("input", { bubbles: true })); });
  await pressEscape();
  expect(onClose).toHaveBeenCalledTimes(1);
  await act(() => { button("Keep editing").click(); });
  expect(title().value).toBe("Dentist, bring the form");
  expect(document.activeElement).toBe(title());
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

// Open the links in an event's notes as one group. `openLinks` is a fake: the real one has its own tests (openLinks.test.ts).
const LINKS = "Agenda https://agenda.example.com/a\nDoc https://docs.example.com/b and https://docs.example.com/c";
const URLS = ["https://agenda.example.com/a", "https://docs.example.com/b", "https://docs.example.com/c"];
const done = (o: Partial<OpenedLinks> = {}): OpenedLinks => ({ opened: 3, failed: 0, grouped: 3, stale: false, ...o });
type OpenLinks = NonNullable<EventDialogProps["openLinks"]>;
const withNotes = (notes: string, extra: Record<string, unknown> = {}) =>
  ({ initial: { ...newDraft(new Date(2026, 11, 8, 10).getTime()), title: "Fixture session", notes, ...extra } }) as Partial<EventDialogProps>;
const linksButton = () => [...root.querySelectorAll("button")].find(b => /^(Open \d+ links? in a new group|Opening…)$/.test(b.textContent?.trim() ?? ""));
const notesBox = () => {
  const box = root.querySelector<HTMLTextAreaElement>("textarea");
  if (!box) throw new Error("The notes box is not on screen");
  return box;
};
const pressLinks = () => act(() => {
  const found = linksButton();
  if (!found) throw new Error("The links button is not on screen");
  found.click();
});
const pressClose = () => act(() => {
  const found = root.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
  if (!found) throw new Error("The close button is not on screen");
  found.click();
});
const typeNotes = (notes: string) => act(() => { notesBox().value = notes; notesBox().dispatchEvent(new Event("input", { bubbles: true })); });
const pressEscape = (el: Element | null = title()) => act(() => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
const said = () => [...root.querySelectorAll('[role="status"]')].map(e => e.textContent?.trim()).join(" | ");
const cancelButtons = () => [...root.querySelectorAll("button")].filter(b => b.textContent?.trim() === "Cancel");

it("shows no links button without a link in the notes, or without the openLinks prop", async () => {
  const openLinks = vi.fn<OpenLinks>(async () => done());
  for (const notes of ["Bring your laptop", "Agenda http://localhost/a and https://127.0.0.1/b"]) {
    await show({ ...withNotes(notes, { link: "https://meet.example.com/room" }), openLinks });
    expect(linksButton()).toBeUndefined();
  }
  await show({ ...withNotes("Join https://meet.example.com/room", { link: "https://meet.example.com/room" }), openLinks });
  expect(linksButton()).toBeUndefined();
  await show(withNotes(LINKS), "no-prop");
  expect(linksButton()).toBeUndefined();
});

it("says how many links, and follows the notes as they are edited", async () => {
  await show({ ...withNotes(LINKS), openLinks: vi.fn<OpenLinks>(async () => done()) });
  expect(linksButton()?.textContent?.trim()).toBe("Open 3 links in a new group");
  await typeNotes("Only https://agenda.example.com/a here");
  expect(linksButton()?.textContent?.trim()).toBe("Open 1 link in a new group");
  await typeNotes("No links now");
  expect(linksButton()).toBeUndefined();
});

it("keeps the links button on a read-only event, and disables it while deleting is reviewed or a save runs", async () => {
  const openLinks = vi.fn<OpenLinks>(async () => done());
  await show({ ...withNotes(LINKS), mode: "edit", readOnly: true, openLinks });
  expect(linksButton()).toBeTruthy();
  const save = gate();
  const onSave = vi.fn(() => save.pending);
  await show({ ...withNotes(LINKS), mode: "edit", onSave, onDelete: async () => {}, openLinks }, "editable");
  expect(linksButton()?.closest("fieldset")?.disabled).toBe(false);
  await act(() => { button("Delete").click(); });
  expect(linksButton()?.closest("fieldset")?.disabled).toBe(true);
  await act(() => { button("Keep it").click(); });
  expect(linksButton()?.closest("fieldset")?.disabled).toBe(false);
  try {
    await act(() => { button("Save").click(); });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(linksButton()?.closest("fieldset")?.disabled).toBe(true);
  } finally { await act(async () => { save.resolve(); }); }
});

it("asks which pages first and opens nothing, leaving Cancel and Save alone", async () => {
  const openLinks = vi.fn<OpenLinks>(async () => done());
  const onSave = vi.fn(async () => {});
  const onClose = vi.fn();
  await show({ ...withNotes(LINKS), openLinks, onSave, onClose });
  await pressLinks();
  expect(openLinks).not.toHaveBeenCalled();
  expect(said()).toBe("Open these 3 pages in Browser? agenda.example.com, docs.example.com");
  expect(linksButton()).toBeUndefined();
  expect(cancelButtons()).toHaveLength(1);
  expect(button("Create event")).toBeTruthy();
  expect(document.activeElement).toBe(button("Open"));
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it("says the links open together while the lab is on, and keeps its words for one link", async () => {
  const label = () => document.querySelector<HTMLButtonElement>("button .i-link, button svg")?.closest("form, [role=dialog]")?.textContent ?? "";
  await show({ ...withNotes(LINKS), linksTogether: true, openLinks: vi.fn<OpenLinks>(async () => done()) });
  expect(label()).toMatch(/Open \d links together/);
  await show({ ...withNotes("See https://agenda.example.com/a"), linksTogether: true, openLinks: vi.fn<OpenLinks>(async () => done()) }, "one");
  expect(label()).toContain("Open 1 link in a new group");
});

it("says \"this page\" for one link, names every host, and cuts a very long host from the front", async () => {
  await show({ ...withNotes("See https://agenda.example.com/a"), openLinks: vi.fn<OpenLinks>(async () => done()) });
  await pressLinks();
  expect(said()).toBe("Open this page in Browser? agenda.example.com");
  const many = ["one", "two", "three", "four", "five", "six"].map(h => `https://${h}.example.com/`).join(" ");
  await show({ ...withNotes(many), openLinks: vi.fn<OpenLinks>(async () => done()) }, "many");
  await pressLinks();
  expect(said()).toBe("Open these 6 pages in Browser? one.example.com, two.example.com, three.example.com, four.example.com, five.example.com, six.example.com");
  const eight = Array.from({ length: 8 }, (_, i) => `https://h${i}.example.com/`).join(" ");
  await show({ ...withNotes(eight), openLinks: vi.fn<OpenLinks>(async () => done()) }, "eight");
  await pressLinks();
  expect(said()).toBe(`Open these 8 pages in Browser? ${Array.from({ length: 8 }, (_, i) => `h${i}.example.com`).join(", ")}`);
  // The end of a host says whose site it is, so a long one loses its front, never its end.
  const spoof = `login.bank.com.${"a".repeat(40)}.evil-site.example`;
  await show({ ...withNotes(`https://${spoof}/x`), openLinks: vi.fn<OpenLinks>(async () => done()) }, "long");
  await pressLinks();
  expect(said()).toBe(`Open this page in Browser? …${spoof.slice(-39)}`);
  expect(said()).toContain("evil-site.example");
  expect(said()).not.toContain("login.bank");
});

it("Not now closes the question, opens nothing and returns focus to the links button", async () => {
  const openLinks = vi.fn<OpenLinks>(async () => done());
  const onClose = vi.fn();
  await show({ ...withNotes(LINKS), openLinks, onClose });
  await pressLinks();
  await act(() => { button("Not now").click(); });
  expect(button("Open")).toBeUndefined();
  expect(openLinks).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(linksButton());
});

it("Escape or the close button while the question is open closes only the question", async () => {
  const openLinks = vi.fn<OpenLinks>(async () => done());
  const onClose = vi.fn();
  await show({ ...withNotes(LINKS), openLinks, onClose });
  await act(() => { title().value = "Unsent revised title"; title().dispatchEvent(new Event("input", { bubbles: true })); });
  await pressLinks();
  await pressEscape();
  expect(button("Open")).toBeUndefined();
  expect(button("Keep editing")).toBeUndefined();
  expect(title().value).toBe("Unsent revised title");
  expect(onClose).not.toHaveBeenCalled();
  expect(openLinks).not.toHaveBeenCalled();
  await pressLinks();
  await pressClose();
  expect(button("Open")).toBeUndefined();
  expect(button("Keep editing")).toBeUndefined();
  expect(onClose).not.toHaveBeenCalled();
  await pressEscape();
  expect(button("Keep editing")).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
});

it("Escape while the delete review is up answers the review, not the links question behind it", async () => {
  const openLinks = vi.fn<OpenLinks>(async () => done());
  const onClose = vi.fn();
  await show({ ...withNotes(LINKS), mode: "edit", onSave: async () => {}, onDelete: async () => {}, openLinks, onClose });
  await pressLinks();
  await act(() => { button("Delete").click(); });
  expect(button("Keep it")).toBeTruthy();
  expect(button("Open")).toBeTruthy();
  await pressEscape();
  expect(button("Keep it")).toBeUndefined();
  expect(button("Open")).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
  await pressEscape();
  expect(button("Open")).toBeUndefined();
  expect(openLinks).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it("Open sends the three pages in order under the title and says what happened", async () => {
  const openLinks = vi.fn<OpenLinks>(async () => done());
  const onSave = vi.fn(async () => {});
  const onClose = vi.fn();
  await show({ ...withNotes(LINKS), openLinks, onSave, onClose });
  await pressLinks();
  await act(async () => { button("Open").click(); });
  expect(openLinks).toHaveBeenCalledTimes(1);
  const [urls, name, current] = openLinks.mock.calls[0] ?? [];
  expect(urls).toEqual(URLS);
  expect(name).toBe("Fixture session");
  expect(current?.()).toBe(true);
  expect(root.querySelector('p.when-said[role="status"]')?.textContent).toBe("Opened 3 tabs in “Fixture session”");
  expect(linksButton()?.textContent?.trim()).toBe("Open 3 links in a new group");
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(title().value).toBe("Fixture session");
});

it("groups under Meeting when the event has no title", async () => {
  const openLinks = vi.fn<OpenLinks>(async () => done({ opened: 1, grouped: 1 }));
  await show({ ...withNotes("https://agenda.example.com/a", { title: "" }), openLinks });
  await pressLinks();
  await act(async () => { button("Open").click(); });
  expect(openLinks.mock.calls[0]?.[1]).toBe("Meeting");
  expect(said()).toBe("Opened 1 tab in “Meeting”");
});

it("opens exactly the pages that were shown, even if the notes change while asking", async () => {
  const openLinks = vi.fn<OpenLinks>(async () => done());
  await show({ ...withNotes(LINKS), openLinks });
  await pressLinks();
  await typeNotes(`${LINKS} https://extra.example.com/d`);
  await act(async () => { button("Open").click(); });
  expect(openLinks.mock.calls[0]?.[0]).toEqual(URLS);
});

it("tells a partial or failed result in plain words", async () => {
  const cases: [Partial<OpenedLinks>, string][] = [
    [{ opened: 2, failed: 1, grouped: 2 }, "Opened 2 of 3 links. 1 couldn't be opened."],
    [{ opened: 0, failed: 3, grouped: 0 }, "Couldn't open any of the links. Try again, or open them yourself."],
    [{ opened: 3, grouped: 0 }, "The links are open, but they couldn't be put in a group."],
  ];
  for (const [result, sentence] of cases) {
    await show({ ...withNotes(LINKS), openLinks: vi.fn<OpenLinks>(async () => done(result)) }, sentence);
    await pressLinks();
    await act(async () => { button("Open").click(); });
    expect(said()).toBe(sentence);
  }
});

it("says nothing for a stale result, and stays calm when the request fails", async () => {
  await show({ ...withNotes(LINKS), openLinks: vi.fn<OpenLinks>(async () => done({ stale: true })) });
  await pressLinks();
  await act(async () => { button("Open").click(); });
  expect(said()).toBe("");
  await show({ ...withNotes(LINKS), openLinks: vi.fn<OpenLinks>(() => Promise.reject(new Error("boom"))) }, "rejects");
  await pressLinks();
  await act(async () => { button("Open").click(); });
  expect(said()).toBe("Couldn't open the links. Try again, or open them yourself.");
  expect(linksButton()?.textContent?.trim()).toBe("Open 3 links in a new group");
});

it("shows Opening… while running and ignores a second press", async () => {
  const run = gate();
  const openLinks = vi.fn<OpenLinks>(async () => { await run.pending; return done(); });
  await show({ ...withNotes(LINKS), openLinks });
  await pressLinks();
  await act(() => { button("Open").click(); });
  expect(linksButton()?.textContent?.trim()).toBe("Opening…");
  expect(linksButton()?.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(linksButton());
  await pressLinks();
  expect(button("Open")).toBeUndefined();
  expect(openLinks).toHaveBeenCalledTimes(1);
  await act(async () => { run.resolve(); });
  await act(async () => {});
  expect(said()).toBe("Opened 3 tabs in “Fixture session”");
});

it("closing the dialog while opening stops further tabs and shows nothing on a later dialog", async () => {
  const run = gate();
  const openLinks = vi.fn<OpenLinks>(async () => { await run.pending; return done(); });
  const onClose = vi.fn();
  await show({ ...withNotes(LINKS), openLinks, onClose });
  await pressLinks();
  await act(() => { button("Open").click(); });
  const current = openLinks.mock.calls[0]?.[2];
  expect(current?.()).toBe(true);
  await pressEscape();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(current?.()).toBe(false);
  await show({ ...withNotes(LINKS), openLinks: vi.fn<OpenLinks>(async () => done()) }, "replacement");
  await act(async () => { run.resolve(); });
  expect(said()).toBe("");
  const second = gate();
  const later = vi.fn<OpenLinks>(async () => { await second.pending; return done(); });
  await show({ ...withNotes(LINKS), openLinks: later, onClose }, "again");
  await pressLinks();
  await act(() => { button("Open").click(); });
  const again = later.mock.calls[0]?.[2];
  await act(() => { button("Cancel").click(); });
  expect(again?.()).toBe(false);
  await act(async () => { second.resolve(); });
  expect(said()).toBe("");
});

const found = <T,>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`Missing ${what}`);
  return v;
};
const moreHead = () => found(root.querySelector<HTMLButtonElement>(".event-form .mini-disc-head"), "More options");
const moreBody = () => found(root.querySelector<HTMLElement>(".event-form .mini-disc-body"), "More options body");
const typeInto = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => act(() => {
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
});

it("folds Repeat, People, Join link, Live and Notes under More options for a new event", async () => {
  await show({});
  expect(moreHead().textContent).toContain("More options");
  expect(moreHead().getAttribute("aria-expanded")).toBe("false");
  expect(moreHead().textContent).toContain("Repeat, people, place, join link, live session, notes");
  expect(moreBody().hidden).toBe(true);
  for (const field of ['input[name="schedule-people"]', 'input[name="schedule-link"]', "textarea"]) {
    expect(moreBody().querySelector(field), field).not.toBeNull();
  }
});

it("opens More options when the event already uses them", async () => {
  const day = new Date(2026, 11, 8, 10).getTime();
  for (const [key, extra] of [["people", { people: "Ana" }], ["link", { link: "https://example.test/room" }], ["repeat", { repeat: "weekly" as const }]] as const) {
    await show({ mode: "edit", initial: { ...newDraft(day), title: "Planning", ...extra } }, key);
    expect(moreHead().getAttribute("aria-expanded"), key).toBe("true");
    expect(moreBody().hidden, key).toBe(false);
    expect(moreHead().textContent, key).not.toContain("Repeat, people");
  }
});

it("opens More options to show a join link problem, and again after a refused save", async () => {
  const onSave = vi.fn(async () => {});
  await show({ onSave });
  await act(() => moreHead().click());
  await typeInto(found(root.querySelector<HTMLInputElement>('input[name="schedule-link"]'), "Join link"), "example.test/room");
  expect(moreBody().hidden).toBe(false);
  expect(moreBody().textContent).toContain("The join link must start with https://");
  await act(() => moreHead().click());
  expect(moreBody().hidden).toBe(true);
  await act(() => button("Create event").click());
  expect(onSave).not.toHaveBeenCalled();
  expect(moreBody().hidden).toBe(false);
  expect(moreBody().textContent).toContain("The join link must start with https://");
});

it("says only what a private event means under Who can see it", async () => {
  const day = new Date(2026, 11, 8, 10).getTime();
  await show({ initial: { ...newDraft(day), title: "Shared" } }, "everyone");
  expect(root.textContent).not.toContain("can see it.");
  expect(root.textContent).not.toContain("Stays on this device");
  await show({ initial: { ...newDraft(day, undefined, "me"), title: "Private" } }, "me");
  expect(root.textContent).toContain("Stays on this device. It is not shared and not synced to anyone.");
});

it("saves notes typed after opening More options", async () => {
  const onSave = vi.fn(async () => {});
  await show({ onSave });
  await act(() => moreHead().click());
  expect(moreBody().hidden).toBe(false);
  await typeInto(found(moreBody().querySelector("textarea"), "Notes"), "Bring the draft");
  await act(() => button("Create event").click());
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ notes: "Bring the draft" }), "everyone");
});

const labelled = (text: string) => {
  const label = [...root.querySelectorAll("label")].find(l => l.textContent?.trim() === text);
  return label ? root.querySelector<HTMLInputElement>(`#${CSS.escape(label.htmlFor)}`) : null;
};
const field = (text: string) => {
  const input = labelled(text);
  if (!input) throw new Error(`Missing field ${text}`);
  return input;
};
const type = (input: HTMLInputElement, value: string) => act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });

it("asks how often and how many times only for a series, and saves what was chosen", async () => {
  const onSave = vi.fn(async () => {});
  const start = newDraft(new Date(2026, 11, 8, 10).getTime());
  await show({ onSave, initial: { ...start, title: "Rent", repeat: "monthly" } });
  expect(labelled("Until")).toBeTruthy();
  await type(field("Every"), "2");
  await type(field("Or stop after"), "6");
  expect(root.textContent).toContain("months");
  await act(() => { button("Create event").click(); });
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ repeat: "monthly", every: 2, count: 6 }), "everyone");

  await show({ initial: { ...start, title: "Standup", repeat: "weekdays" } }, "weekdays");
  expect(labelled("Every")).toBeNull();
  expect(labelled("Or stop after")).toBeTruthy();
  await show({ initial: { ...start, title: "Once" } }, "single");
  expect(labelled("Every")).toBeNull();
  expect(labelled("Until")).toBeNull();
  expect(labelled("Or stop after")).toBeNull();
});

it("says what is wrong with every N next to the field and does not save", async () => {
  const onSave = vi.fn(async () => {});
  await show({ onSave, initial: { ...newDraft(new Date(2026, 11, 8, 10).getTime()), title: "Rent", repeat: "weekly" } });
  await type(field("Every"), "0");
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Use a whole number from 1 to 99.");
  await act(() => { button("Create event").click(); });
  expect(onSave).not.toHaveBeenCalled();
});

it("moves the end with the start, so an hour stays an hour", async () => {
  const onSave = vi.fn(async (_value: ScheduleEvent) => {});
  await show({ onSave, initial: { ...newDraft(new Date(2026, 11, 8, 10).getTime()), title: "Call the bank" } });
  await type(field("Starts"), "");
  await type(field("Starts"), "16:00");
  expect(field("Ends").value).toBe("17:00");
  expect(root.textContent).toContain("Tuesday, 1 hr");
  await type(field("Ends"), "16:20");
  await type(field("Starts"), "18:00");
  expect(field("Ends").value).toBe("18:20");
  await act(() => { button("Create event").click(); });
  expect(onSave.mock.calls[0]?.[0]).toMatchObject({ start: new Date(2026, 11, 8, 18).getTime(), end: new Date(2026, 11, 8, 18, 20).getTime() });
});
it("puts the contact picked in Mini's own list after the names typed, and offers none to a viewer", async () => {
  let say: (cmd: { name: string; args?: unknown }) => void = () => {};
  const off = watchContactPick({ on: (_e, f) => { const had = say; say = (c) => { had(c); f(c); }; return () => {}; } });
  const post = vi.fn(), real = Object.getOwnPropertyDescriptor(window, "parent");
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: post } });
  const pick = () => root.querySelector<HTMLButtonElement>(`[aria-label="${CHOOSE_CONTACT}"]`);
  const people = () => root.querySelector<HTMLInputElement>('[name="schedule-people"]');
  try {
    await show({ initial: { ...newDraft(new Date(2026, 11, 8, 10).getTime()), title: "Tiles", people: "Ben" } });
    expect(pick()).toBeNull();
    await act(() => say({ name: "contact.pick.may", args: { on: true } }));
    await act(() => pick()?.click());
    await act(() => say({ name: "contact.picked", args: { id: post.mock.calls[0]?.[0].id, name: "Asha Rao" } }));
    expect(people()?.value).toBe("Ben, Asha Rao");
    expect(document.activeElement).toBe(people());
    await show({ mode: "edit", initial: { ...newDraft(new Date(2030, 2, 9, 10).getTime()), title: "Review", people: "Ben" }, sharedEvent: true, readOnly: true }, "viewer");
    expect(pick()).toBeNull();
  } finally {
    await act(() => say({ name: "contact.pick.may", args: { on: false } }));
    if (real) Object.defineProperty(window, "parent", real);
    off();
  }
});

it("saves with Enter from the date, the times and the link, and leaves People alone", async () => {
  for (const [field, saves] of [["date", 1], ["start", 1], ["end", 1], ["link", 1], ["people", 0]] as const) {
    const onSave = vi.fn(async () => {});
    await show({ mode: "edit", initial: { ...newDraft(new Date(2030, 2, 9, 10).getTime()), title: "Review", people: "Asha", link: "https://example.test/room" }, onSave }, field);
    const input = root.querySelector<HTMLInputElement>(`input[name="schedule-${field}"]`);
    if (!input) throw new Error(`Missing ${field}`);
    await act(() => { input.focus(); input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(onSave, field).toHaveBeenCalledTimes(saves);
  }
});
