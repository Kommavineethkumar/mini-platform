// @vitest-environment happy-dom
// The Browser's lists and panels move only as the answer to a press, never while they are read, typed in or first drawn.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { applyMotion, clearGhosts, markActed } from "@mini/kit";
import { useOpens, useRowMotion, useStepSettle } from "./rowMotion";

const proto = HTMLElement.prototype as unknown as { animate?: unknown };
let root: HTMLElement;
let moved: string[] = [];

const typed = () => {
  const box = document.createElement("input");
  root.append(box);
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  box.remove();
};

beforeEach(() => {
  moved = [];
  proto.animate = function (this: HTMLElement) { moved.push(this.hasAttribute("data-exit") ? `left:${this.id || this.textContent}` : this.dataset.flipKey ?? this.id); return { cancel() {}, finish() {} }; };
  // Layout stand-in: everything on the page is a line of 20 px, in document order.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const y = [...document.querySelectorAll("[data-line]")].indexOf(this) * 20;
    return { left: 0, top: y, right: 100, bottom: y + 20, width: 100, height: 20, x: 0, y, toJSON: () => ({}) } as DOMRect;
  });
  root = document.createElement("div");
  document.body.append(root);
  applyMotion("full");
  typed(); // nothing pressed lately
});
afterEach(() => {
  act(() => render(null, root));
  clearGhosts();
  root.remove();
  delete proto.animate;
  vi.restoreAllMocks();
});

describe("rows", () => {
  function List({ keys, ready, view }: { keys: string[]; ready?: boolean; view?: string }) {
    const ref = useRef<HTMLDivElement>(null);
    useRowMotion(ref, keys, { ready, view });
    return <div ref={ref} id="list" data-line="">{keys.map((k) => <p key={k} data-line="" data-flip-key={k}>{k}</p>)}</div>;
  }
  const show = (keys: string[], ready = true, view = "") => act(() => render(<List keys={keys} ready={ready} view={view} />, root));

  it("closes up after a removal the person pressed for, and not after one that came by itself", () => {
    show(["a", "b", "c"]);
    show(["a", "c"]);
    expect(moved).toEqual([]);
    markActed();
    show(["c"]);
    expect(moved).toEqual(["left:a", "c"]);
  });

  it("draws the first rows of a page that was opened by a press where they are", () => {
    markActed();
    show([], false);
    show(["a", "b"], true);
    expect(moved).toEqual([]);
    show(["b"], true);
    expect(moved).toContain("b");
  });

  it("shows no scroll bar for rows that are only passing the edge", async () => {
    show(["a", "b", "c"]);
    const list = root.querySelector<HTMLElement>("#list");
    if (!list) throw new Error("no list");
    list.style.overflowY = "auto";
    markActed();
    show(["a", "c"]);
    expect(list.style.overflowY).toBe("hidden");
    await vi.waitFor(() => expect(list.style.overflowY).toBe("auto"));
  });

  it("settles whole when it shows another list", () => {
    show(["a", "b"], true, "all");
    markActed();
    show(["b"], true, "folder");
    expect(moved).toEqual(["list"]);
  });
});

describe("a panel that is only on the page while open", () => {
  let press: () => void;
  function Page({ open }: { open: boolean }) {
    const above = useRef<HTMLElement>(null), page = useRef<HTMLDivElement>(null);
    press = useOpens(above, open, () => page.current?.querySelector<HTMLElement>("#panel"));
    return <div ref={page}><header ref={above} data-line=""><b data-line="">Head</b></header>{open && <section id="panel" data-line="">Panel</section>}<ul id="under" data-line="" /></div>;
  }
  const show = (open: boolean) => act(() => render(<Page open={open} />, root));

  it("drops in and pushes what stands under it, and lets it back up", () => {
    show(false);
    markActed(); press(); show(true);
    expect(moved).toEqual(["under", "panel"]);
    moved = [];
    markActed(); press(); show(false);
    expect(moved).toEqual(["under"]);
  });

  it("is simply there when nobody pressed", () => {
    show(false);
    press(); show(true);
    expect(moved).toEqual([]);
  });
});

it("a question's next step settles after a press only", () => {
  function Ask({ step }: { step: string }) {
    const box = useRef<HTMLDivElement>(null);
    useStepSettle(step, () => box.current?.children);
    return <div ref={box}><span id={step} key={step}>{step}</span></div>;
  }
  const show = (step: string) => act(() => render(<Ask step={step} />, root));
  show("ask"); show("range");
  expect(moved).toEqual([]);
  markActed(); show("confirm");
  expect(moved).toEqual(["confirm"]);
});
