// @vitest-environment happy-dom
// Reopen closed window in the command bar: listed only while a Browser is in front (the answer needs a Browser view), plain
// words, and it sends the command to that view.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const notifyView = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./appCommand", async (orig) => ({ ...(await orig<typeof import("./appCommand")>()), notifyView }));

import { COMMANDS, PALETTE_COMMANDS } from "./commands";
import { focusedId, layout } from "../state/store";

const entry = () => PALETTE_COMMANDS.find((c) => c.name === "browser.reopenWindow");
const put = (appId: string) => { layout.value = { mode: 1, items: [{ id: "view", appId, viewId: "main", slot: "pane" }] }; focusedId.value = "view"; };

beforeEach(() => notifyView.mockClear());
afterEach(() => { layout.value = { mode: 1, items: [] }; focusedId.value = null; });

describe("Reopen closed window in the command bar", () => {
  it("says it in plain words, with the shortcut", () => {
    expect(entry()).toMatchObject({ title: "Reopen closed window", sub: "Bring back the window you just closed", shortcut: "Mod+Alt+Shift+T" });
    expect(entry()?.keywords).toEqual(expect.arrayContaining(["window", "reopen", "closed", "restore", "undo"]));
  });
  it("is listed only while the Browser is in front", () => {
    put("dev.mini.notes");
    expect(entry()?.available()).toBe(false);
    put("dev.mini.browser");
    expect(entry()?.available()).toBe(true);
  });
  it("asks the Browser view in front, and does nothing when there is none", () => {
    put("dev.mini.notes");
    COMMANDS["browser.reopenWindow"]?.();
    expect(notifyView).not.toHaveBeenCalled();
    put("dev.mini.browser");
    COMMANDS["browser.reopenWindow"]?.();
    expect(notifyView).toHaveBeenCalledExactlyOnceWith("view", "browser.reopenWindow");
  });
});
