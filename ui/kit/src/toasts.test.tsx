// @vitest-environment happy-dom
// ToastStack measures each toast's natural height (scrollHeight, a forced layout) only when the toasts or their
// content change, or when a ResizeObserver reports a card resized; a hover or a re-render with the same toasts reads
// no layout.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ToastStack, type StackToast } from "./toasts";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

let root: HTMLElement;
let reads = 0;
/** Natural heights by toast text; a toast whose text is not listed is 44 px tall. */
let tall: Record<string, number> = {};
const observers: FakeObserver[] = [];
class FakeObserver {
  targets = new Set<Element>();
  constructor(readonly cb: ResizeObserverCallback) { observers.push(this); }
  observe(el: Element) { this.targets.add(el); }
  unobserve(el: Element) { this.targets.delete(el); }
  disconnect() { this.targets.clear(); }
  fire() { this.cb([], this as unknown as ResizeObserver); }
}
const realRO = globalThis.ResizeObserver;

beforeEach(() => {
  reads = 0;
  tall = {};
  observers.length = 0;
  globalThis.ResizeObserver = FakeObserver as unknown as typeof ResizeObserver;
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    reads++;
    return tall[this.querySelector(".tt")?.textContent ?? ""] ?? 44;
  });
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  vi.restoreAllMocks();
  globalThis.ResizeObserver = realRO;
});

const show = (items: StackToast[]) => act(() => { render(<ToastStack items={items} onDismiss={() => {}} />, root); });
const section = () => {
  const el = root.querySelector<HTMLElement>("section.mini-toasts");
  if (!el) throw new Error("no toast region");
  return el;
};
/** The stacked offset (`--y`) of each card, front first. */
const offsets = () => [...root.querySelectorAll<HTMLElement>(".mini-toast")].map((el) => el.style.getPropertyValue("--y"));

describe("ToastStack layout reads", () => {
  it("reads no layout on a hover or a re-render with the same toasts", () => {
    const a: StackToast = { id: 1, text: "Installed Notes" }, b: StackToast = { id: 2, text: "Saved", actions: [{ label: "Undo", run: () => {} }] };
    show([a, b]);
    const settled = reads;
    expect(settled).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) show([a, b]);
    // The shell rebuilds the item objects on every render: equal content is not re-measured either.
    show([{ ...a }, { ...b, actions: [{ label: "Undo", run: () => {} }] }]);
    act(() => { section().dispatchEvent(new Event("mouseenter")); });
    act(() => { section().dispatchEvent(new Event("mouseleave")); });
    expect(reads).toBe(settled);
  });

  it("re-measures when a toast is added or its text changes, and stacks by the new heights", () => {
    const copied: StackToast = { id: 2, text: "Copied" };
    show([copied]);
    tall = { "Uploading a much longer name that wraps": 70 };
    // The last item is the front of the stack.
    show([copied, { id: 1, text: "Uploading" }]);
    expect(offsets()).toEqual(["0", "52"]);
    const before = reads;
    show([copied, { id: 1, text: "Uploading a much longer name that wraps" }]);
    expect(reads).toBeGreaterThan(before);
    expect(offsets()).toEqual(["0", "78"]);
  });

  it("re-measures in the next frame when the observer reports a resize (a narrower window, a text-scale change)", async () => {
    const a: StackToast = { id: 1, text: "Synced" }, b: StackToast = { id: 2, text: "Shared" };
    show([a, b]);
    expect(offsets()).toEqual(["0", "52"]);
    const ro = observers.at(-1);
    if (!ro) throw new Error("no observer");
    expect(ro.targets.size).toBe(2);
    tall = { Shared: 90 };
    const before = reads;
    act(() => { ro.fire(); ro.fire(); });
    // Nothing is read inside the observer callback itself.
    expect(reads).toBe(before);
    await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(undefined))); });
    expect(offsets()).toEqual(["0", "98"]);
    expect(reads - before).toBe(2); // one measure of both cards for the two notifications
    show([a]);
    expect(observers.at(-1)?.targets.size).toBe(1);
  });

  it("without ResizeObserver, measures on every render as before", () => {
    globalThis.ResizeObserver = undefined as unknown as typeof ResizeObserver;
    const a: StackToast = { id: 1, text: "Synced" };
    show([a]);
    const settled = reads;
    show([a]);
    expect(reads).toBeGreaterThan(settled);
  });
  describe("stepping aside for an open menu or popover", () => {
    const rects = (m: Record<string, [number, number, number, number]>) => vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const key = Object.keys(m).find((k) => this.matches(k));
      const [l, t, r, b] = key ? present(m[key]) : [0, 0, 0, 0];
      return { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t, x: l, y: t, toJSON() {} } as DOMRect;
    });
    const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(undefined))); await new Promise((r) => setTimeout(r, 0)); });
    const menu = (cls = "mini-menu") => { const m = document.createElement("div"); m.className = cls; document.body.appendChild(m); return m; };

    it("sets data-yield while a menu reaches over the stack, and clears it when the menu closes", async () => {
      rects({ ".mini-toast": [16, 600, 374, 700], ".mini-menu": [8, 48, 382, 650] });
      show([{ id: 1, text: "Quarterly planning wants to connect" }]);
      await frame();
      expect(section().hasAttribute("data-yield")).toBe(false);
      const m = menu();
      await frame();
      expect(section().hasAttribute("data-yield")).toBe(true);
      m.remove();
      await frame();
      expect(section().hasAttribute("data-yield")).toBe(false);
    });

    it("leaves the stack alone when the menu is clear of it, and for a popover that overlaps it", async () => {
      rects({ ".mini-toast": [16, 600, 374, 700], ".mini-menu": [8, 48, 382, 560], ".collab-pop": [100, 650, 300, 760] });
      show([{ id: 1, text: "Synced" }]);
      const m = menu();
      await frame();
      expect(section().hasAttribute("data-yield")).toBe(false);
      const p = menu("collab-pop");
      await frame();
      expect(section().hasAttribute("data-yield")).toBe(true);
      m.remove(); p.remove();
    });

    it("steps aside for the command palette too, where a narrow window puts it over the stack", async () => {
      rects({ ".mini-toast": [16, 600, 374, 700], ".palette": [8, 120, 382, 660] });
      show([{ id: 1, text: "Synced" }]);
      const p = menu("palette");
      await frame();
      expect(section().hasAttribute("data-yield")).toBe(true);
      p.remove();
      await frame();
      expect(section().hasAttribute("data-yield")).toBe(false);
    });

    it("is behind a dialog from the moment it opens, behind the command bar when that is all there is, and in front again after", async () => {
      show([{ id: 1, text: "Synced" }]);
      const behind = () => section().getAttribute("data-behind"), told = () => act(async () => { await Promise.resolve(); });
      expect(behind()).toBeNull();
      const p = menu("palette");
      await told();
      expect(behind()).toBe("picker");
      const d = menu("mini-dialog");
      await told();
      expect(behind()).toBe("dialog");
      d.remove();
      await told();
      expect(behind()).toBe("picker");
      p.remove();
      await told();
      expect(behind()).toBeNull();
    });

    it("is behind a dialog that was open before the toast came", () => {
      const d = menu("mini-dialog");
      show([{ id: 1, text: "Synced" }]);
      expect(section().getAttribute("data-behind")).toBe("dialog");
      d.remove();
    });

    // WebKit restyles the whole page for such a rule whenever a dialog comes or goes.
    it("asks the page for a dialog only where the stack does not mark itself", () => {
      const css = readFileSync("src/tokens.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(css.match(/^:root[^{\n]*:has\(\.(?:mini-dialog|palette)\)[^{]*/gm)?.filter((s) => !s.startsWith(":root:not([data-toasts-marked]):has(") || s.includes(":not(:has("))).toEqual([]);
      show([]);
      expect(document.documentElement.hasAttribute("data-toasts-marked")).toBe(true);
    });

    it("steps aside for a menu that was already open when the toast arrived", async () => {
      rects({ ".mini-toast": [16, 600, 374, 700], ".mini-menu": [8, 48, 382, 650] });
      const m = menu();
      show([{ id: 1, text: "Synced" }]);
      await frame();
      expect(section().hasAttribute("data-yield")).toBe(true);
      m.remove();
    });
  });
});

describe("a running toast action", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("keeps its name and says it is busy, while only the other actions wait", async () => {
    vi.useFakeTimers();
    let finish = () => {};
    const approve = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const deny = vi.fn();
    show([{ id: 1, text: "Run the build?", actions: [{ label: "Approve", run: approve, kind: "primary" }, { label: "Deny", run: deny }] }]);
    const button = (name: string) => present([...root.querySelectorAll<HTMLButtonElement>(".mini-toast .ta button")].find((b) => b.textContent?.includes(name)));

    act(() => { button("Approve").click(); });
    expect(approve).toHaveBeenCalledTimes(1);
    expect(button("Approve").textContent).toBe("Approve");
    expect(button("Approve").getAttribute("aria-busy")).toBe("true");
    // A fast call changes nothing the person sees: the pressed button is not disabled, so it keeps focus.
    expect(button("Approve").disabled).toBe(false);
    expect(button("Deny").disabled).toBe(true);

    // A repeat press while it runs is ignored.
    act(() => { button("Approve").click(); });
    expect(approve).toHaveBeenCalledTimes(1);

    // A slow call adds the kit's spinner beside the name; the name never turns into "…".
    act(() => { vi.advanceTimersByTime(1000); });
    expect(button("Approve").querySelector("[aria-hidden='true']")).not.toBeNull();
    expect(button("Approve").textContent).not.toContain("…");

    await act(async () => { finish(); await Promise.resolve(); });
    expect(button("Approve").hasAttribute("aria-busy")).toBe(false);
    expect(button("Approve").disabled).toBe(false);
    expect(button("Deny").disabled).toBe(false);
  });

  it("keeps an action the caller disabled disabled", () => {
    show([{ id: 1, text: "Saved", actions: [{ label: "Undo", run: () => {}, disabled: true }] }]);
    expect(present(root.querySelector<HTMLButtonElement>(".mini-toast .ta button")).disabled).toBe(true);
  });

  it("one whose action took it away leaves a fading picture, out of the way of the next", () => {
    vi.useFakeTimers();
    const proto = HTMLElement.prototype as unknown as { animate?: unknown };
    proto.animate = () => ({ onfinish: null, oncancel: null });
    const css = document.head.appendChild(document.createElement("style"));
    css.textContent = ".mini-toast { position: absolute; --exit: on; }";
    show([{ id: 1, text: "Note moved to Trash", actions: [{ label: "Undo", run: () => {} }] }]);
    show([]);
    const picture = present(root.querySelector<HTMLElement>("[data-exit]"));
    expect([picture.textContent?.includes("Note moved to Trash"), picture.getAttribute("aria-hidden"), picture.hasAttribute("inert")]).toEqual([true, "true", true]);
    show([{ id: 2, text: "Note restored" }]);
    expect(root.querySelectorAll(".mini-toast:not([data-exit])")).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(root.querySelector("[data-exit]")).toBeNull();
    css.remove();
    delete proto.animate;
    vi.useRealTimers();
  });
});
