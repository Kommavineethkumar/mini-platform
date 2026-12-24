// @vitest-environment happy-dom
// An ask shown again is in the person's words. What they pointed at goes by its name, never its path or markup.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { commit } from "../src/core/app/history";
import { type Pointed, withPointed } from "../src/core/point";
import { pastAsks } from "../src/ui/Thread";
import { ChangesSheet } from "../src/ui/WorkingSheets";

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); root.remove(); });

const pin: Pointed = { path: "main > button:nth-of-type(1)", kind: "button", text: "Add habit", html: '<button id="add" class="button primary">' };

it("Up in the change box brings back the words alone", () => {
  expect(pastAsks(["Make it blue", withPointed("Make it bigger", [pin])])).toEqual(["Make it blue", "Make it bigger"]);
});

it("names what was pointed at", async () => {
  document.body.appendChild(root);
  const app = await commit(undefined, {
    html: "<!doctype html><html lang=\"en\"><body><h1>Habits</h1></body></html>", header: { name: "Habits", description: "", icon: "check", permissions: [] },
    ask: withPointed("Make it bigger", [pin]), status: "done", reply: "", at: 1,
  });
  await act(async () => { render(h(ChangesSheet, { app, index: 0, onClose: vi.fn() }), root); });
  expect(document.querySelector(".bd-changes-ask")?.textContent).toBe("You asked: Make it bigger (about the button “Add habit”)");
});
