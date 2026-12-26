import { describe, expect, it } from "vitest";
import { addOnSlots, handedNote } from "./addOnSlots";
import { insideApp } from "./logic";

const point = { id: "editor.command", version: "1.0.0", title: "Commands in the More menu", ui: { slot: "context-menu" as const } };
const addOn = { extends: [{ app: "dev.mini.editor", point: "editor.command", range: "^1.0.0" }], contributes: { "editor.command": [{ id: "sort", title: "Sort lines", handlers: { run: "l.sort.v1" } }] } };

describe("an add-on's row in the Library", () => {
  it("is a menu item of its host, and says what the add-on is handed", () => {
    const slots = addOnSlots(addOn, "dev.mini.editor", { extensionPoints: [point] });
    expect(slots.map((s) => `${s.label}: ${s.title}`)).toEqual(["Menu item: Sort lines"]);
    expect(handedNote(slots, "Editor")).toContain("Editor hands it what you are working on");
    expect(handedNote(addOnSlots(addOn, "dev.mini.editor"), "Editor")).toBe(""); // a host that is not known declares nothing
  });
  it("is announced on the host's own page", () => {
    expect(insideApp({ views: [], actions: [], extensionPoints: [point] } as never)).toEqual(["A place for add-ons: Commands in the More menu"]);
  });
});
