// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Instance } from "../src/core/types";
import { editing } from "../src/ui/ctx";
import "../src/ui/EditWidget";
import { openEdit } from "../src/ui/Grid";
import { decl, key, labHost, mountLab, press, settle } from "./labKit";

const app = (id: string, widget: string, o: Partial<Instance> = {}): Instance => ({ id, ref: { t: "app", app: "dev.mini.teamboard", widget }, size: "m", ...o });
const root = document.createElement("div");
beforeEach(() => { document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); editing.value = null; });
const shown = () => [...root.querySelectorAll<HTMLElement>(".grid > .w")].map((el) => el.dataset.id);
const host = () => {
  const h = labHost([decl("dev.mini.teamboard", "due", { title: "Due soon" }), decl("dev.mini.teamboard", "done", { title: "Done lately" }), decl("dev.mini.teamboard", "notes", { title: "Pinned notes" })]);
  h.data["dev.mini.teamboard/due"] = { kind: "list", title: "Due soon", items: [{ title: "Send the invoice" }] };
  h.data["dev.mini.teamboard/done"] = { kind: "list", title: "Done lately", items: [{ title: "Book the room" }] };
  h.data["dev.mini.teamboard/notes"] = { kind: "empty", title: "Pinned notes", empty: { text: "No pinned notes yet." } };
  return h;
};

describe("Widget stacks", () => {
  it("draws one widget of a stack, the one with something to show, and flips by hand", async () => {
    const { store } = await mountLab(root, { host: host(), items: [app("notes", "notes", { stack: "s" }), app("due", "due", { stack: "s" }), app("done", "done")] });
    await settle();
    // Pinned notes is first, but empty: Due soon comes forward.
    expect(shown()).toEqual(["due", "done"]);
    expect(root.querySelector(".w[data-stack]")?.getAttribute("aria-label")).toContain("in front of a stack of 2");
    expect(root.querySelector(".stk-dots")?.getAttribute("aria-label")).toBe("2 widgets share this spot. In front because the others have nothing to show now.");
    await press("Previous widget in this spot");
    expect(shown()).toEqual(["notes", "done"]);
    expect(store.announce.value).toBe("Pinned notes is in front, 1 of 2.");
    expect(root.querySelector(".stk-dots")?.getAttribute("aria-label")).toContain("You picked this one for now.");
    // The arrow keys on the dots flip too, and the keyboard stays on the dots.
    await key(root.querySelector('.stk-dot[aria-current="true"]') as HTMLElement, "ArrowRight");
    expect(shown()).toEqual(["due", "done"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Due soon, 2 of 2");
  });

  it("pins one in front, and unpinning lets the stack choose again", async () => {
    const { store } = await mountLab(root, { host: host(), items: [app("notes", "notes", { stack: "s" }), app("due", "due", { stack: "s" })] });
    await settle();
    await press("Previous widget in this spot");
    await press("Pin Pinned notes in front");
    expect(store.doc.value?.items.find((i) => i.id === "notes")?.stackPin).toBe(true);
    expect(store.toastText.value).toBe("Pinned notes stays in front.");
    expect(shown()).toEqual(["notes"]);
    await press("Unpin Pinned notes");
    expect(store.doc.value?.items.some((i) => i.stackPin)).toBe(false);
  });

  it("makes a stack in Edit widget, sets what brings a widget forward, and takes one out", async () => {
    const { store } = await mountLab(root, { host: host(), items: [app("due", "due"), app("done", "done", { size: "l" }), app("notes", "notes")] });
    await settle();
    await act(async () => { openEdit("due", { x: 0, y: 0 }); });
    await settle();
    await press("Stack");
    const pick = [...document.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.textContent === "Done lately")) as HTMLSelectElement;
    await act(async () => { pick.value = "done"; pick.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    expect(store.doc.value?.items.map((i) => [i.id, i.stack !== undefined, i.size])).toEqual([["done", true, "l"], ["due", true, "l"], ["notes", false, "m"]]);
    expect(store.toastText.value).toBe("Due soon shares a spot with Done lately.");
    // The widget that was just moved is the one shown, so the person sees where it went.
    expect(shown()).toEqual(["due", "notes"]);
    const when = [...document.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.textContent === "In the evening")) as HTMLSelectElement;
    await act(async () => { when.value = "evening"; when.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(store.doc.value?.items.find((i) => i.id === "due")?.stackWhen).toBe("evening");
    await press("Take Done lately out of the stack");
    expect(store.doc.value?.items.every((i) => i.stack === undefined)).toBe(true);
    expect(shown()).toEqual(["due", "done", "notes"]);
    await press("Undo");
    expect(store.doc.value?.items.filter((i) => i.stack).length).toBe(2);
  });
});
