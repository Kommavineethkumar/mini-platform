// @vitest-environment happy-dom
// Find in all tabs in the command bar: listed only while a Browser is in front (it searches that view's tabs), plain
// words, and it sends the command to that view and puts the keyboard in it, for its field to be typed in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const notifyView = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./appCommand", async (orig) => ({ ...(await orig<typeof import("./appCommand")>()), notifyView }));

import { COMMANDS, PALETTE_COMMANDS } from "./commands";
import { focusedId, layout } from "../state/store";

const entry = () => PALETTE_COMMANDS.find((c) => c.name === "browser.findInTabs");
const put = (appId: string) => { layout.value = { mode: 1, items: [{ id: "view", appId, viewId: "main", slot: "pane" }] }; focusedId.value = "view"; };

beforeEach(() => notifyView.mockClear());
afterEach(() => { layout.value = { mode: 1, items: [] }; focusedId.value = null; });

describe("Find in all tabs in the command bar", () => {
  it("says it in plain words, with the shortcut", () => {
    expect(entry()).toMatchObject({ title: "Find in all tabs", sub: "Search the pages you have open for a word or phrase", shortcut: "Mod+Alt+F" });
    expect(entry()?.keywords).toEqual(expect.arrayContaining(["find", "search", "tabs", "word"]));
  });
  it("is listed only while the Browser is in front", () => {
    put("dev.mini.notes");
    expect(entry()?.available()).toBe(false);
    put("dev.mini.browser");
    expect(entry()?.available()).toBe(true);
  });
  it("asks the Browser view in front and gives it the keyboard, and does nothing when there is none", async () => {
    const frame = document.createElement("iframe");
    frame.dataset.item = "view";
    document.body.append(frame);
    put("dev.mini.notes");
    COMMANDS["browser.findInTabs"]?.();
    expect(notifyView).not.toHaveBeenCalled();
    put("dev.mini.browser");
    COMMANDS["browser.findInTabs"]?.();
    expect(notifyView).toHaveBeenCalledExactlyOnceWith("view", "browser.findInTabs");
    await vi.waitFor(() => expect(document.activeElement).toBe(frame));
    frame.remove();
  });
});
