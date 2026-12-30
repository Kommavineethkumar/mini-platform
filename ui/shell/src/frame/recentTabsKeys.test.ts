// @vitest-environment happy-dom
// The Browser's Ctrl+Tab list from the shell's own document (frame/recentTabsKeys.ts): Ctrl+Tab and Ctrl+Shift+Tab open and
// step it, Control coming up lands, Escape or losing the window closes it. The shell sends only the step (`shell.recents`); the
// Browser draws and decides. Pure state machine: the sender is passed in.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { focusedId, layout } from "../state/store";
import { registerFrame } from "./bridge";
import { isRecentsChord, recentsBlur, recentsKeyDown, recentsKeyUp, recentsOpen, recentsStep, resetRecentsForTest } from "./recentTabsKeys";

const key = (over: Partial<KeyboardEvent>) => ({ key: "", ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, repeat: false, isComposing: false, ...over }) as KeyboardEvent;
const tab = (over: Partial<KeyboardEvent> = {}) => key({ key: "Tab", ctrlKey: true, ...over });
let sent: string[] = [];
const send = (a: string) => { sent.push(a); return true; };

beforeEach(() => { sent = []; resetRecentsForTest(); });

describe("the chord", () => {
  it("is Ctrl+Tab and Ctrl+Shift+Tab, never with ⌘ or Alt, on every platform", () => {
    expect(isRecentsChord(tab())).toBe(true);
    expect(isRecentsChord(tab({ shiftKey: true }))).toBe(true);
    expect(isRecentsChord(tab({ metaKey: true }))).toBe(false);
    expect(isRecentsChord(tab({ altKey: true }))).toBe(false);
    expect(isRecentsChord(key({ key: "Tab" }))).toBe(false);
    expect(isRecentsChord(tab({ isComposing: true }))).toBe(false);
  });
});

describe("a session", () => {
  it("opens on Ctrl+Tab, steps back with Shift, and lands when Control comes up", () => {
    expect(recentsKeyDown(tab(), send)).toBe(true);
    expect(recentsKeyDown(tab({ shiftKey: true }), send)).toBe(true);
    expect(recentsOpen()).toBe(true);
    expect(recentsKeyUp(key({ key: "Control" }), send)).toBe(true);
    expect(sent).toEqual(["next", "back", "release"]);
    expect(recentsOpen()).toBe(false);
  });
  it("a held Tab is one press: the key is taken but does not step again", () => {
    recentsKeyDown(tab(), send);
    expect(recentsKeyDown(tab({ repeat: true }), send)).toBe(true);
    expect(sent).toEqual(["next"]);
  });
  it("Escape closes it without landing, and only while it is open", () => {
    expect(recentsKeyDown(key({ key: "Escape", ctrlKey: true }), send)).toBe(false);
    recentsKeyDown(tab(), send);
    expect(recentsKeyDown(key({ key: "Escape", ctrlKey: true }), send)).toBe(true);
    expect(sent).toEqual(["next", "cancel"]);
    expect(recentsOpen()).toBe(false);
  });
  it("losing the window closes it, and a Control keyup with nothing open does nothing", () => {
    expect(recentsKeyUp(key({ key: "Control" }), send)).toBe(false);
    recentsBlur(send);
    expect(sent).toEqual([]);
    recentsKeyDown(tab(), send);
    recentsBlur(send);
    expect(sent).toEqual(["next", "cancel"]);
    expect(recentsOpen()).toBe(false);
  });
  it("a Browser that did not take the step opens no session", () => {
    expect(recentsKeyDown(tab(), () => false)).toBe(false);
    expect(recentsOpen()).toBe(false);
  });
  it("a step from a native page (the shell is told the act) follows the same rules", () => {
    expect(recentsStep("next", send)).toBe(true);
    expect(recentsOpen()).toBe(true);
    expect(recentsStep("release", send)).toBe(true);
    expect(recentsOpen()).toBe(false);
    expect(recentsStep("release", send)).toBe(false); // nothing open: nothing sent
    expect(recentsStep("open" as never, send)).toBe(false);
    expect(sent).toEqual(["next", "release"]);
  });
});

describe("the Browser view a session is with", () => {
  const appId = "dev.mini.browser";
  const frame = (itemId: string, app = appId) => {
    const post = vi.fn();
    const reg = registerFrame({ itemId, appId: app, win: { postMessage: post } as unknown as Window, hostOrigin: "http://h", handler: () => {} });
    reg.ctx.ready = true;
    return { reg, acts: () => post.mock.calls.map(([m]) => m.act) };
  };
  const press = (e: KeyboardEvent) => recentsKeyDown(e);

  it("hears that Control came up after another pane was pressed meanwhile, so its list does not stay over the page", () => {
    const [a, b, notes] = [frame("v_a"), frame("v_b"), frame("v_n", "dev.mini.notes")];
    layout.value = { mode: 3, items: [["v_a", appId], ["v_b", appId], ["v_n", "dev.mini.notes"]].map(([id, app]) => ({ id, appId: app, viewId: "main", slot: "pane" })) } as never;
    try {
      for (const other of ["v_b", "v_n"]) {
        focusedId.value = "v_a";
        expect(press(tab())).toBe(true);
        focusedId.value = other;
        expect(recentsKeyUp(key({ key: "Control" }))).toBe(true);
      }
      focusedId.value = "v_a";
      press(tab());
      focusedId.value = "v_n";
      recentsBlur();
      expect(a.acts()).toEqual(["next", "release", "next", "release", "next", "cancel"]);
      expect(b.acts()).toEqual([]);
      expect(notes.acts()).toEqual([]);
      // The next session is with the view that is in front then.
      focusedId.value = "v_b";
      press(tab());
      recentsKeyUp(key({ key: "Control" }));
      expect(b.acts()).toEqual(["next", "release"]);
    } finally {
      for (const f of [a, b, notes]) f.reg.unregister();
      layout.value = { mode: 1, items: [] }; focusedId.value = null;
    }
  });
});
