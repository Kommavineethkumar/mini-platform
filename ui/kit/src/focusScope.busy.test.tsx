// @vitest-environment happy-dom
// A dialog that is drawn first while its work still runs has no way out yet (`onClose` is undefined, so that a press cannot cut
// the work short). It gets one as soon as the work is done, and Escape has to know: the look back's sheet, drawn once a note was
// shared, answered no Escape for as long as it was open.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Dialog } from "./index";

let root: HTMLElement;
let closed: string[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); closed = []; });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const esc = () => { const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }); act(() => { document.dispatchEvent(e); }); return e; };
function Two({ under = true, busy }: { under?: boolean; busy: boolean }) {
  return <>
    {under && <Dialog title="Under" onClose={() => closed.push("under")}>a</Dialog>}
    <Dialog title="Over" onClose={busy ? undefined : () => closed.push("over")}>b</Dialog>
  </>;
}
const draw = (busy: boolean, under = true) => act(() => render(<Two busy={busy} under={under} />, root));

describe("a dialog that opens while its work still runs", () => {
  it("closes on Escape once the work is done", () => {
    draw(true, false);
    esc();
    expect(closed).toEqual([]);
    draw(false, false);
    expect(esc().defaultPrevented).toBe(true);
    expect(closed).toEqual(["over"]);
  });
  it("does not leave Escape to the dialog under it while it has no way out", () => {
    draw(true);
    esc();
    expect(closed).toEqual([]);
    draw(false);
    esc();
    expect(closed).toEqual(["over"]);
  });
  it("keeps Escape to itself when it gets busy again", () => {
    draw(false);
    draw(true);
    expect(esc().defaultPrevented).toBe(true);
    expect(closed).toEqual([]);
  });
});
