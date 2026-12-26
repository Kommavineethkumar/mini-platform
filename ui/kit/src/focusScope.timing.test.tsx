// @vitest-environment happy-dom
// Focus scopes (useFocusScope) answer Escape from the moment they are on screen: an overlay that has painted but waits a
// frame before listening drops an Escape pressed right away (the island's card stayed open under labs.islandcc).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { Dialog, Field, Popover, useFocusScope } from "./index";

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

describe("an overlay whose field takes focus by itself", () => {
  function WithField() {
    const ref = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null);
    // What a browser does with `autofocus` when the field comes on the page: before any effect that waits for a frame.
    useLayoutEffect(() => field.current?.focus(), []);
    useFocusScope(ref, { trap: true });
    return <div ref={ref} role="dialog"><input ref={field} /></div>;
  }
  it("gives focus back to what opened it", async () => {
    const skip = document.createElement("a"), opener = document.createElement("button");
    skip.href = "#main";
    root.before(opener, skip);
    opener.focus();
    await act(async () => { render(<WithField />, root); });
    expect(document.activeElement?.tagName).toBe("INPUT");
    await act(async () => { render(null, root); });
    expect(document.activeElement).toBe(opener);
    skip.remove(); opener.remove();
  });
});

describe("a field that asks for the focus", () => {
  const form = <><button type="button">First on the page</button><Field ariaLabel="Name" value="" autoFocus /></>;
  it.each([["a dialog", <Dialog key="d" title="Add" onClose={() => {}}>{form}</Dialog>], ["a panel", <Popover key="p" role="dialog" x={0} y={0} label="Add" onClose={() => {}}><input aria-label="Other" />{form}</Popover>]])("has it in %s, whatever comes before", async (_, overlay) => {
    await act(async () => { render(overlay, root); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Name");
  });
});
