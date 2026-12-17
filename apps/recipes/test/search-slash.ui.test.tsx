// @vitest-environment happy-dom
// "/" puts the cursor in the recipe search, unless the person is typing somewhere else or holds a modifier.
import { describe, expect, it } from "vitest";
import { isSlashToFocus } from "../src/ui/slash";

const ev = (o: Partial<KeyboardEvent> & { target?: EventTarget | null }) =>
  ({ key: "/", metaKey: false, ctrlKey: false, altKey: false, isComposing: false, defaultPrevented: false, target: document.body, ...o }) as KeyboardEvent;

describe("slash to search", () => {
  it("focuses on a plain / outside fields", () => {
    expect(isSlashToFocus(ev({}))).toBe(true);
  });
  it("leaves other keys, modifiers and composition alone", () => {
    expect(isSlashToFocus(ev({ key: "a" }))).toBe(false);
    expect(isSlashToFocus(ev({ metaKey: true }))).toBe(false);
    expect(isSlashToFocus(ev({ ctrlKey: true }))).toBe(false);
    expect(isSlashToFocus(ev({ isComposing: true }))).toBe(false);
  });
  it("lets / be typed in a field or a dialog", () => {
    const input = document.createElement("input");
    const area = document.createElement("textarea");
    const dlg = document.createElement("div"); dlg.setAttribute("role", "dialog");
    const inner = document.createElement("button"); dlg.append(inner);
    document.body.append(input, area, dlg);
    expect(isSlashToFocus(ev({ target: input }))).toBe(false);
    expect(isSlashToFocus(ev({ target: area }))).toBe(false);
    expect(isSlashToFocus(ev({ target: inner }))).toBe(false);
    input.remove(); area.remove(); dlg.remove();
  });
});
