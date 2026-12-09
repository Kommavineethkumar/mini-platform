// @vitest-environment happy-dom
// ErrorCard in a DOM: the three parts in order under a heading, the one primary action (focusable, works, can take focus),
// Details as the only other button, and an absent "What is safe" left out rather than filled in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { ErrorCard } from "./errorCard";
import * as kit from "../index";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const mount = (vnode: ComponentChild) => act(() => { render(vnode, root); });
const card = () => one<HTMLElement>(".mini-error-card");
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
/** The one element matching `sel` (under `from`, default the root); fails the test when there is none. */
const one = <T extends Element = HTMLElement>(sel: string, from: ParentNode = root): T => { const el = from.querySelector<T>(sel); if (!el) throw new Error(`missing ${sel}`); return el; };
const facts = () => [...root.querySelectorAll(".mini-fail-facts > .mini-fail-fact")];

describe("ErrorCard", () => {
  it("is exported from the kit", () => {
    expect(kit.ErrorCard).toBe(ErrorCard);
  });

  it("draws What happened, What is safe and One thing to do in order, under a heading, as an alert", () => {
    mount(<ErrorCard title="Mini cannot load activity" happened="The host did not answer." safe="Nothing was changed." todo="Try again." action={{ label: "Try again", icon: "refresh", onClick: () => {} }} />);
    expect(card().classList.contains("mini-fail-card")).toBe(true);
    expect(card().getAttribute("data-tone")).toBe("error");
    const title = one(".mini-fail-title");
    expect(title.getAttribute("role")).toBe("heading");
    expect(title.getAttribute("aria-level")).toBe("2");
    expect(title.textContent).toBe("Error: Mini cannot load activity");
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(facts().map(f => one("dt", f).textContent)).toEqual(["1What happened", "2What is safe", "3One thing to do"]);
    expect(facts().map(f => one("dd", f).textContent)).toEqual(["The host did not answer.", "Nothing was changed.", "Try again."]);
  });

  it("has one primary action that is a focusable button and runs its handler", () => {
    const retry = vi.fn();
    mount(<ErrorCard title="T" happened="H" todo="Try again." action={{ label: "Try again", icon: "refresh", onClick: retry }} />);
    const primary = root.querySelectorAll<HTMLButtonElement>(".mini-fail-acts button.primary");
    expect(primary).toHaveLength(1);
    expect(primary[0].textContent?.trim()).toBe("Try again");
    expect(primary[0].disabled).toBe(false);
    primary[0].focus();
    expect(document.activeElement).toBe(primary[0]);
    act(() => { primary[0].click(); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("focusAction moves focus to the action when the card appears", () => {
    mount(<ErrorCard title="T" happened="H" action={{ label: "Try again", onClick: () => {} }} focusAction />);
    expect(document.activeElement?.textContent?.trim()).toBe("Try again");
  });

  it("leaves out What is safe when it is not given, and numbers the rest 1, 2", () => {
    mount(<ErrorCard title="T" happened="H" todo="Try again." />);
    expect(facts().map(f => f.getAttribute("data-step"))).toEqual(["1", "3"]);
    expect(facts().map(f => one("dt", f).textContent)).toEqual(["1What happened", "2One thing to do"]);
    expect(root.textContent).not.toContain("What is safe");
  });

  it("Details is the only other button, and opens the technical text", () => {
    mount(<ErrorCard title="T" happened="H" action={{ label: "Try again", onClick: () => {} }} details="HTTP 503 from /api/v1/activity" />);
    expect(buttons().map(b => b.textContent?.trim())).toEqual(["Try again", "Details"]);
    act(() => { buttons()[1].click(); });
    expect(one(".mini-fail-details pre").textContent).toBe("HTTP 503 from /api/v1/activity");
  });

  it("draws no action row with no action and no details", () => {
    mount(<ErrorCard title="T" happened="H" />);
    expect(root.querySelector(".mini-fail-acts")).toBeNull();
    expect(buttons()).toHaveLength(0);
  });

  it("draws a staged fix in place of the thing to do, with its diff, and Undo after the action", () => {
    const apply = vi.fn(), undo = vi.fn();
    mount(<ErrorCard title="T" happened="H" staged={{ change: "Turn files off.", diff: ["− files: On", "+ files: Off"] }} action={{ label: "Fix it", onClick: apply }} undo={{ label: "Undo", onClick: undo }} />);
    expect(card().getAttribute("data-staged")).toBe("true");
    expect(facts().map(f => one("dt", f).textContent)).toEqual(["1What happened", "2Already staged"]);
    expect([...root.querySelectorAll(".mini-fail-diff li")].map(li => li.getAttribute("data-sign"))).toEqual(["del", "ins"]);
    expect(buttons().map(b => b.textContent?.trim())).toEqual(["Fix it", "Undo"]);
    act(() => { buttons()[0].click(); buttons()[1].click(); });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("tone ok (a fix that ran) is a status, not an alert", () => {
    mount(<ErrorCard title="Fixed" happened="H" tone="ok" />);
    expect(card().getAttribute("data-tone")).toBe("ok");
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(root.querySelector('[role="status"]')).not.toBeNull();
  });

  it("a warning is a status, not an alert; class and id are forwarded", () => {
    mount(<ErrorCard title="T" happened="H" tone="warn" class="in-pane" id="e1" />);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(card().className).toBe("mini-fail-card mini-error-card in-pane");
    expect(card().id).toBe("e1");
  });

  it("takes a quieter second button only beside a staged fix, so a plain error keeps its one action", () => {
    const tryIt = vi.fn();
    mount(<ErrorCard title="T" happened="H" action={{ label: "Try again", onClick: () => {} }} secondary={{ label: "Try it on a copy", onClick: tryIt }} />);
    expect(buttons().map(b => b.textContent?.trim())).toEqual(["Try again"]);
    mount(<ErrorCard title="T" happened="H" staged={{ change: "Two changes.", diff: ["− a", "+ b"] }} action={{ label: "Fix it", onClick: () => {} }} secondary={{ label: "Try it on a copy", onClick: tryIt }} />);
    expect(buttons().map(b => b.textContent?.trim())).toEqual(["Fix it", "Try it on a copy"]);
    act(() => { buttons()[1].click(); });
    expect(tryIt).toHaveBeenCalledTimes(1);
  });
});
