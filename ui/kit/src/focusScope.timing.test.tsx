// @vitest-environment happy-dom
// Focus scopes (useFocusScope) answer Escape from the moment they are on screen: an overlay that has painted but waits a
// frame before listening drops an Escape pressed right away (the island's card stayed open under labs.islandcc).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { Dialog, useFocusScope } from "./index";

let root: HTMLElement;
let closed = 0;

function Overlay() {
  const ref = useRef<HTMLDivElement>(null);
  useFocusScope(ref, { onEscape: () => { closed++; }, trap: true });
  return <div ref={ref} role="dialog"><button type="button">Close</button></div>;
}

beforeEach(() => { root = document.createElement("div"); document.body.append(root); closed = 0; });
afterEach(() => { render(null, root); root.remove(); });

describe("an overlay answers Escape as soon as it is on screen", () => {
  it("an Escape pressed before the next frame closes it", () => {
    // A plain render (no act): passive effects wait for a frame, layout effects run in this commit.
    render(<Overlay />, root);
    expect(root.querySelector('[role="dialog"]')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(closed).toBe(1);
  });
});

describe("dialog focus restoration", () => {
  it.each([undefined, false])("keeps existing restoration unless the dialog opts out (%s)", async restoreFocus => {
    root.innerHTML = '<button type="button">Opener</button><button type="button">Next action</button><div></div>';
    const [opener, next] = root.querySelectorAll("button"), overlay = root.querySelector("div")!;
    opener!.focus();
    await act(() => render(<Dialog title="Example" onClose={() => {}} restoreFocus={restoreFocus} />, overlay));
    expect(overlay.contains(document.activeElement)).toBe(true);
    next!.focus();
    await act(() => render(null, overlay));
    expect(document.activeElement).toBe(restoreFocus === false ? next : opener);
  });
});
