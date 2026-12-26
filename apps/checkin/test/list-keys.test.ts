// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { goOnWithList, listEnter } from "../src/listKeys";

/** The text after Enter at the "|", with the cursor marked again; null when Enter is left to the browser. */
const enter = (marked: string): string | null => {
  const at = marked.indexOf("|"), text = marked.replace("|", ""), edit = listEnter(text, at);
  return edit && `${text.slice(0, edit.from)}${edit.insert}|${text.slice(edit.to)}`;
};

describe("Enter in a list", () => {
  it.each([
    ["- One|", "- One\n- |"],
    ["- One|\n- Two", "- One\n- |\n- Two"],
    ["* One and| two", "* One and\n* | two"],
    ["9. Nine|", "9. Nine\n10. |"],
    ["  - Under|", "  - Under\n  - |"],
    ["- [x] Done|", "- [x] Done\n- [ ] |"],
    ["- One\n- |", "- One\n|"],
    ["- One\n- |\n- Two", "- One\n|\n- Two"],
  ])("%j", (before, after) => { expect(enter(before)).toBe(after); });
  it.each(["Plain|", "|- One", "-| One", "-5 degrees|", "- One\n\nWords|", ""])("is a plain new line for %j", s => { expect(enter(s || "|")).toBeNull(); });
});

it("edits the box and says so, and leaves the other keys and an open composition alone", () => {
  const box = document.createElement("textarea"), heard = vi.fn();
  document.body.append(box);
  box.addEventListener("input", heard);
  const press = (o: KeyboardEventInit) => {
    box.value = "- One"; box.setSelectionRange(5, 5);
    const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...o });
    let used = false;
    box.addEventListener("keydown", k => { used = goOnWithList(k); }, { once: true });
    box.dispatchEvent(e);
    return [used, e.defaultPrevented, box.value];
  };
  expect(press({})).toEqual([true, true, "- One\n- "]);
  expect(heard).toHaveBeenCalled();
  for (const o of [{ shiftKey: true }, { ctrlKey: true }, { metaKey: true }, { isComposing: true }, { key: "a" }]) expect(press(o)).toEqual([false, false, "- One"]);
  box.remove();
});
