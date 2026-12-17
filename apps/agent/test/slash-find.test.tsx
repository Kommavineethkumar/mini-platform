// @vitest-environment happy-dom
// "/" jumps to a list's find box, unless the person is typing in a field or holds a modifier.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { slashTakesFind, useSlashFind } from "../src/ui/slashFind";

const press = (over: Partial<KeyboardEvent> = {}) => ({ key: "/", ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, ...over });

it("takes / only outside fields and without modifiers", () => {
  const div = document.createElement("div");
  const input = document.createElement("input");
  expect(slashTakesFind(press(), div)).toBe(true);
  expect(slashTakesFind(press(), input)).toBe(false);
  expect(slashTakesFind(press({ metaKey: true }), div)).toBe(false);
  expect(slashTakesFind(press({ key: "a" }), div)).toBe(false);
});

it("focuses the named find box on /", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  function View() { useSlashFind("Find a thing"); return <input aria-label="Find a thing" />; }
  await act(() => { render(<View />, root); });
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }));
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Find a thing");
  render(null, root);
  root.remove();
});
