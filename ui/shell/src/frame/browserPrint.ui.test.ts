// @vitest-environment happy-dom
// Print or save as PDF in the command bar: listed only while a Browser is in front (the answer needs a Browser view and its
// engine), plain words, and it sends the command to that view. The Browser says plainly where its engine cannot.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const notifyView = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./appCommand", async (orig) => ({ ...(await orig<typeof import("./appCommand")>()), notifyView }));

import { COMMANDS, PALETTE_COMMANDS } from "./commands";
import { focusedId, layout } from "../state/store";

const entry = () => PALETTE_COMMANDS.find((c) => c.name === "browser.savePdf");
const put = (appId: string) => { layout.value = { mode: 1, items: [{ id: "view", appId, viewId: "main", slot: "pane" }] }; focusedId.value = "view"; };

beforeEach(() => notifyView.mockClear());
afterEach(() => { layout.value = { mode: 1, items: [] }; focusedId.value = null; });

describe("Print in the command bar", () => {
  it("says it in plain words, found by print, pdf and save page as pdf", () => {
    expect(entry()).toMatchObject({ title: "Print page or save as PDF", sub: "Open the print window, or keep the page as a PDF" });
    expect(entry()?.keywords).toEqual(expect.arrayContaining(["print", "pdf", "save", "page", "paper"]));
  });
  it("is listed only while the Browser is in front", () => {
    put("dev.mini.notes");
    expect(entry()?.available()).toBe(false);
    put("dev.mini.browser");
    expect(entry()?.available()).toBe(true);
  });
  it("asks the Browser view in front, and does nothing when there is none", () => {
    put("dev.mini.notes");
    COMMANDS["browser.savePdf"]?.();
    expect(notifyView).not.toHaveBeenCalled();
    put("dev.mini.browser");
    COMMANDS["browser.savePdf"]?.();
    expect(notifyView).toHaveBeenCalledExactlyOnceWith("view", "browser.savePdf");
  });
});
