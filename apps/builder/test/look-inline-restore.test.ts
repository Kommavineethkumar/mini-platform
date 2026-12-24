import { expect, it } from "vitest";
import { bootLook } from "../src/core/look";

function fakeStyle(initial: Record<string, [string, string]> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getPropertyValue: (key: string) => values.get(key)?.[0] ?? "",
    getPropertyPriority: (key: string) => values.get(key)?.[1] ?? "",
    setProperty: (key: string, value: string, priority = "") => { values.set(key, [value, priority]); },
    removeProperty: (key: string) => { values.delete(key); },
  };
}

function fakePreview(root = fakeStyle(), body = fakeStyle()) {
  const parent = {};
  let receive: (event: { source: object; data: object }) => void = () => { throw new Error("Missing look callback"); };
  const win = {
    parent, document: { documentElement: { style: root }, body: { style: body } },
    addEventListener: (_name: string, handler: typeof receive) => { receive = handler; },
  };
  bootLook(win as unknown as Window, { channel: "fixture" });
  const show = (look: { vars?: Record<string, string>; font?: string } = {}) =>
    receive({ source: parent, data: { mini_preview_cmd: 1, channel: "fixture", type: "look", ...look } });
  return { show };
}

it("restores exact pre-existing inline variables and font priority after a second preview and Cancel", () => {
  const root = fakeStyle({ "--accent": ["#2468ac", "important"], "--unrelated": ["keep", ""] });
  const body = fakeStyle({ "font-family": ["Original text face", "important"] });
  const { show } = fakePreview(root, body);
  show({ vars: { "--accent": "#123456", "--accent-soft": "#abcdef" }, font: "First choice" });
  expect(root.getPropertyValue("--accent")).toBe("#123456");
  expect(body.getPropertyValue("font-family")).toBe("First choice");
  show({ vars: { "--accent": "#654321" }, font: "Second choice" });
  expect(root.getPropertyValue("--accent")).toBe("#654321");
  expect(root.getPropertyValue("--accent-soft")).toBe("");
  expect(body.getPropertyValue("font-family")).toBe("Second choice");
  show();
  expect(root.getPropertyValue("--unrelated")).toBe("keep");
  expect(root.getPropertyValue("--accent")).toBe("#2468ac");
  expect(root.getPropertyPriority("--accent")).toBe("important");
  expect(body.getPropertyValue("font-family")).toBe("Original text face");
  expect(body.getPropertyPriority("font-family")).toBe("important");
});

it("does not delete a newer inline value supplied by the app while the look was on", () => {
  const root = fakeStyle({ "--accent": ["#2468ac", ""] });
  const body = fakeStyle({ "font-family": ["Original text face", ""] });
  const { show } = fakePreview(root, body);
  show({ vars: { "--accent": "#123456" }, font: "First choice" });
  root.setProperty("--accent", "#776655", "important");
  body.setProperty("font-family", "New app face", "important");
  show();
  expect(root.getPropertyValue("--accent")).toBe("#776655");
  expect(root.getPropertyPriority("--accent")).toBe("important");
  expect(body.getPropertyValue("font-family")).toBe("New app face");
  expect(body.getPropertyPriority("font-family")).toBe("important");
});

it("removes temporary properties that were not inline before the preview", () => {
  const root = fakeStyle(), body = fakeStyle();
  const { show } = fakePreview(root, body);
  show({ vars: { "--accent": "#123456" }, font: "Temporary" });
  show();
  expect(root.getPropertyValue("--accent")).toBe("");
  expect(body.getPropertyValue("font-family")).toBe("");
});
