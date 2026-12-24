// @vitest-environment happy-dom
// The keyboard goes into an app's frame as the answer to a press on its own toolbar or menu, once, and comes back; at no other time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { must } from "../testSupport";
import { PRESS_FOCUS_MS, PRESS_RETURN_MS, frameAsksFocus, frameOverlay, noteKeyInPage, notePress, resetPressFocus } from "./pressFocus";

const byId = (id: string) => must(document.getElementById(id));
const active = () => document.activeElement?.id;

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = `<header class="topband"><button id="more">More</button><button id="inbox">Inbox</button></header>
    <div class="mini-menu"><button id="row">Find in all tabs…</button></div>
    <iframe id="browser" data-item="v1"></iframe><iframe id="notes" data-item="v2"></iframe>`;
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  byId("more").focus();
});
afterEach(() => { resetPressFocus(); vi.restoreAllMocks(); vi.useRealTimers(); document.body.innerHTML = ""; });

describe("the keyboard after a press on an app's own toolbar or menu", () => {
  it("goes into the frame when the app opens a panel, and back to the button when it closes", () => {
    notePress("v1", byId("more"));
    expect(active()).toBe("more"); // a press alone moves nothing
    frameOverlay("v1", true);
    expect(active()).toBe("browser");
    frameOverlay("v1", false);
    vi.advanceTimersByTime(PRESS_RETURN_MS);
    expect(active()).toBe("more");
  });

  it("works while the menu that was pressed is still closing", () => {
    byId("row").focus();
    notePress("v1", byId("more"));
    frameOverlay("v1", true);
    expect(active()).toBe("browser");
    frameOverlay("v1", false);
    vi.advanceTimersByTime(PRESS_RETURN_MS);
    expect(active()).toBe("more");
  });

  it("comes back to the button also when the app had taken the keyboard for its panel by itself", () => {
    notePress("v1", byId("more"));
    byId("browser").focus();
    frameOverlay("v1", true);
    frameOverlay("v1", false);
    vi.advanceTimersByTime(PRESS_RETURN_MS);
    expect(active()).toBe("more");
  });

  it("stays in the frame when it was there before the press", () => {
    byId("browser").focus();
    notePress("v1", byId("more"));
    frameOverlay("v1", true);
    frameOverlay("v1", false);
    vi.advanceTimersByTime(PRESS_RETURN_MS);
    expect(active()).toBe("browser");
  });

  it("never goes to a frame that was not pressed for", () => {
    frameOverlay("v1", true);
    frameAsksFocus("v1");
    expect(active()).toBe("more");
    notePress("v1", byId("more"));
    frameOverlay("v2", true);
    frameAsksFocus("v2");
    expect(active()).toBe("more");
  });

  it("answers a press once, and only for a moment", () => {
    notePress("v1", byId("more"));
    frameAsksFocus("v1");
    expect(active()).toBe("browser");
    byId("more").focus();
    frameAsksFocus("v1");
    frameOverlay("v1", true);
    expect(active()).toBe("more");
    notePress("v1", byId("more"));
    vi.advanceTimersByTime(PRESS_FOCUS_MS + 1);
    frameOverlay("v1", true);
    expect(active()).toBe("more");
  });

  it("leaves the keyboard alone once the person has moved it", () => {
    notePress("v1", byId("more"));
    byId("inbox").focus();
    frameOverlay("v1", true);
    expect(active()).toBe("inbox");
    frameOverlay("v1", false);
    vi.advanceTimersByTime(PRESS_RETURN_MS);
    expect(active()).toBe("inbox");
  });

  it("leaves the keyboard alone under a dialog of the shell", () => {
    document.body.insertAdjacentHTML("beforeend", '<div aria-modal="true"></div>');
    notePress("v1", byId("more"));
    frameOverlay("v1", true);
    expect(active()).toBe("more");
  });

  it("stays in the frame while one panel makes room for the next", () => {
    notePress("v1", byId("more"));
    frameOverlay("v1", true);
    frameOverlay("v1", false);
    frameOverlay("v1", true);
    vi.advanceTimersByTime(PRESS_RETURN_MS * 2);
    expect(active()).toBe("browser");
    frameOverlay("v1", false);
    vi.advanceTimersByTime(PRESS_RETURN_MS);
    expect(active()).toBe("more");
  });

  it("gives the page the keyboard back after a key pressed in it", () => {
    const sent: unknown[] = [];
    const w = window as unknown as { __MINI__?: unknown; ipc?: unknown };
    w.__MINI__ = { desktop: true, token: "t" }; w.ipc = { postMessage: (m: string) => { sent.push(JSON.parse(m)); } };
    try {
      noteKeyInPage("v1"); // the shell's own document still says "more": the page had the keyboard
      frameOverlay("v1", true);
      expect(active()).toBe("browser");
      frameOverlay("v1", false);
      vi.advanceTimersByTime(PRESS_RETURN_MS);
      expect(sent).toEqual([{ type: "window", op: "pageKeyboard", instance: "v1" }]);
    } finally { delete w.__MINI__; delete w.ipc; }
  });

  it("does not come back when the panel led elsewhere: a web page, a shell control, or the app keeps the keyboard", () => {
    const open = () => { byId("more").focus(); notePress("v1", byId("more")); frameOverlay("v1", true); };
    const close = () => { frameOverlay("v1", false); vi.advanceTimersByTime(PRESS_RETURN_MS); };
    open();
    vi.mocked(document.hasFocus).mockReturnValue(false); // a native page took the window's keyboard
    close();
    expect(active()).toBe("browser");
    vi.mocked(document.hasFocus).mockReturnValue(true);
    open();
    byId("inbox").focus();
    close();
    expect(active()).toBe("inbox");
    open();
    frameAsksFocus("v1");
    close();
    expect(active()).toBe("browser");
  });
});
