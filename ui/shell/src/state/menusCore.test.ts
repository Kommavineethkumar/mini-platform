import { describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { bindShellHooks, appsStarting, paletteClosedOnly, watchNavigation, onWindowFront } from "./menusCore";
import { appMenu, finishAppMenu, showAppMenu } from "./appMenu";

describe("menus end when the person goes somewhere else", () => {
  it("not at start, then on every change of where they are", () => {
    const where = signal("a|view1");
    const close = vi.fn();
    const stop = watchNavigation(() => where.value, close);
    expect(close).not.toHaveBeenCalled();
    where.value = "a|view2"; // another view got focus
    expect(close).toHaveBeenCalledWith("navigation");
    where.value = "a|view2|palette"; // the palette opened
    where.value = "b|view2|palette"; // the workspace switched
    expect(close).toHaveBeenCalledTimes(3);
    stop();
    where.value = "c";
    expect(close).toHaveBeenCalledTimes(3);
  });

  it("an unchanged value does not close anything", () => {
    const where = signal("x");
    const close = vi.fn();
    watchNavigation(() => where.value, close);
    where.value = "x";
    expect(close).not.toHaveBeenCalled();
  });
});

describe("a rewrite that leaves where they are unchanged", () => {
  it("does not close a menu (a layout written again with the same views)", () => {
    const layout = signal({ ids: ["v1", "v2"], width: 300 });
    const close = vi.fn();
    watchNavigation(() => layout.value.ids.join(","), close);
    layout.value = { ids: ["v1", "v2"], width: 340 }; // a pane was resized, a title changed: same ids
    expect(close).not.toHaveBeenCalled();
    layout.value = { ids: ["v1"], width: 340 }; // a view closed
    expect(close).toHaveBeenCalledWith("navigation");
  });
});

describe("the desktop's hooks", () => {
  it("nativeClick and windowBlur close menus", () => {
    const close = vi.fn();
    const w: { __MINI_SHELL__?: Record<string, unknown> } = { __MINI_SHELL__: { command: () => true } };
    bindShellHooks(w, close);
    (w.__MINI_SHELL__!.nativeClick as () => void)();
    (w.__MINI_SHELL__!.windowBlur as () => void)();
    expect(close.mock.calls).toEqual([["native-click"], ["blur"]]);
  });

  it("windowFocus says the window came to the front, and closes nothing", () => {
    const close = vi.fn(), front = vi.fn();
    const hooks = bindShellHooks({}, close);
    const stop = onWindowFront(front);
    hooks.windowFocus?.();
    stop();
    hooks.windowFocus?.();
    expect(front).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
  });

  it("keeps what the desktop installed and can be applied again after main.tsx replaces the object", () => {
    const close = vi.fn();
    const w: { __MINI_SHELL__?: Record<string, unknown> } = {};
    bindShellHooks(w, close);
    w.__MINI_SHELL__ = { command: () => true };
    bindShellHooks(w, close);
    expect(typeof w.__MINI_SHELL__.command).toBe("function");
    expect(typeof w.__MINI_SHELL__.nativeClick).toBe("function");
  });
});

describe("a context menu an app asked for", () => {
  const menu = (answer: (s: string | null) => void) => ({ items: [{ id: "a", label: "A" }], x: 1, y: 2, answer });

  it("answers the app with the picked item", () => {
    const answer = vi.fn();
    showAppMenu(menu(answer));
    finishAppMenu("a");
    expect(answer).toHaveBeenCalledWith("a");
    expect(appMenu.value).toBeNull();
  });

  it("answers null when it is dismissed, once", () => {
    const answer = vi.fn();
    showAppMenu(menu(answer));
    finishAppMenu(null);
    finishAppMenu(null);
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer).toHaveBeenCalledWith(null);
  });

  it("a second request answers the first as dismissed, so no app waits forever", () => {
    const first = vi.fn(), second = vi.fn();
    showAppMenu(menu(first));
    showAppMenu(menu(second));
    expect(first).toHaveBeenCalledWith(null);
    expect(second).not.toHaveBeenCalled();
    finishAppMenu("a");
    expect(second).toHaveBeenCalledWith("a");
  });
});

describe("an app starting while a menu is open", () => {
  it("views opening and focus moving between them are not navigation; anything else is", () => {
    expect(appsStarting("v1|v1|||w||", "v2|v1,v2|||w||")).toBe(true);
    expect(appsStarting("|||||", "v1|v1|||w||")).toBe(false); // the workspace differs
    expect(appsStarting("v1|v1,v2|||w||", "v1|v1|||w||")).toBe(false); // a view closed
    expect(appsStarting("v1|v1|||w||", "v1|v1||launcher|w||")).toBe(false);
    expect(appsStarting("v1|v1|||w||", "v1|v1|||x||")).toBe(false);
    expect(appsStarting("v1|v1,v2|||w||", "v2|v1,v2|||w||")).toBe(true); // an app took the keyboard
    const where = signal("v1|v1|||w");
    const close = vi.fn();
    watchNavigation(() => where.value, close, appsStarting);
    where.value = "v2|v1,v2|||w";
    expect(close).not.toHaveBeenCalled();
  });
});

describe("paletteClosedOnly", () => {
  it("is the palette closing with nothing else changing (D-30), and nothing else", () => {
    expect(paletteClosedOnly("v1|v1,v2|palette||w1||", "v1|v1,v2|||w1||")).toBe(true);
    expect(paletteClosedOnly("v1|v1,v2|||w1||", "v1|v1,v2|palette||w1||")).toBe(false);
    expect(paletteClosedOnly("v1|v1,v2|palette||w1||", "v2|v1,v2|||w1||")).toBe(false);
    expect(paletteClosedOnly("v1|v1,v2|palette||w1||", "v1|v1,v2|||w2||")).toBe(false);
  });
});
