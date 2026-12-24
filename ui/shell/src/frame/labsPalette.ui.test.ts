// @vitest-environment happy-dom
// The command bar's rows for labs: found by name, few, and only for what can be used here.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CANVAS_APP } from "../state/labs";
import { apps, boot } from "../state/store";
import { LAB_ROWS_MAX, labPaletteItems } from "./labsPalette";

const app = (id: string) => ({ id, version: "1", manifest: { name: id }, enabled: true }) as never;
beforeEach(() => { apps.value = [app(CANVAS_APP)]; boot.value = { state: "ready" }; });
afterEach(() => { apps.value = []; boot.value = { state: "loading" }; });
const ids = (q: string) => labPaletteItems(q).map((i) => i.id);

describe("labs in the command bar", () => {
  it("finds a lab by its name or an older word for it, says what it does, and opens its switch", () => {
    expect(labPaletteItems("cairn")[0]).toMatchObject({
      title: "Labs · A note when you leave a pane", sub: "When you leave a pane, Mini notes where you were, so you can pick it up again.", data: { route: "settings/labs", row: "lab-cairn" },
    });
    expect(ids("stones")).toContain("lab:cairn");
  });
  it("waits for three letters, needs every word, starts at the start of a word, and lists three at most", () => {
    expect(ids("ca")).toEqual([]);
    expect(ids("cards for tabs")).toContain("lab:tabcards");
    expect(ids("cards zebra")).toEqual([]);
    expect(ids("airn")).toEqual([]);
    expect(ids("the").length).toBeLessThanOrEqual(LAB_ROWS_MAX);
  });
  it("finds the switch for all of Labs by asking for all of them, and not by the words in it alone", () => {
    for (const q of ["all labs", "turn on all labs", "enable labs", "all exp", "every experiment"]) expect(labPaletteItems(q)[0]).toMatchObject({ id: "lab:all", data: { route: "settings/labs", row: "labs-all" } });
    for (const q of ["labs", "turn on", "all features", "enable", "labs zebra"]) expect(ids(q)).not.toContain("lab:all");
    expect(ids("enable labs").length).toBeLessThanOrEqual(LAB_ROWS_MAX);
  });
  it("leaves out a lab whose app is not here", () => {
    expect(ids("sprout")).toEqual(["lab:sprout"]);
    apps.value = [app("dev.mini.notes")];
    expect(ids("sprout")).toEqual([]);
  });
});
