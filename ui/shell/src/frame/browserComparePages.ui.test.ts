// @vitest-environment happy-dom
// Compare pages in the command bar: listed only while a Browser is in front, in plain words, and it sends the command to that view
// and puts the keyboard in it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const notifyView = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./appCommand", async (orig) => ({ ...(await orig<typeof import("./appCommand")>()), notifyView }));

import { COMMANDS, PALETTE_COMMANDS } from "./commands";
import { focusedId, layout } from "../state/store";

const entry = () => PALETTE_COMMANDS.find((c) => c.name === "browser.comparePages");
const put = (appId: string) => { layout.value = { mode: 1, items: [{ id: "view", appId, viewId: "main", slot: "pane" }] }; focusedId.value = "view"; };

beforeEach(() => notifyView.mockClear());
afterEach(() => { layout.value = { mode: 1, items: [] }; focusedId.value = null; });

describe("Compare pages in the command bar", () => {
  it("says it in plain words", () => {
    expect(entry()).toMatchObject({ title: "Compare pages", sub: "Prices, ratings and details of the pages you have open, side by side" });
    expect(entry()?.keywords).toEqual(expect.arrayContaining(["compare", "side by side", "price"]));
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
    COMMANDS["browser.comparePages"]?.();
    expect(notifyView).not.toHaveBeenCalled();
    put("dev.mini.browser");
    COMMANDS["browser.comparePages"]?.();
    expect(notifyView).toHaveBeenCalledExactlyOnceWith("view", "browser.comparePages");
    await vi.waitFor(() => expect(document.activeElement).toBe(frame));
    frame.remove();
  });
});
