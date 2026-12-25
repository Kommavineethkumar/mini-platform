// @vitest-environment happy-dom
// The question in a dialog's own footer: the keyboard comes to it and goes back, and Escape never answers "discard".
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { AskLeave } from "./askLeave";
import { Button, Dialog, Field } from "./components";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0)); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.unstubAllGlobals(); });

/** `lock`: the form is switched off while the question stands. */
function Form({ lock }: { lock: boolean }) {
  const [open, setOpen] = useState(true);
  const [asking, setAsking] = useState(false);
  const [name, setName] = useState("Lamp");
  if (!open) return <p>closed</p>;
  return <Dialog title="Edit" onClose={() => setAsking(true)}
    footer={asking ? <AskLeave question="Discard your changes?" stay="Keep editing" leave="Discard" onStay={() => setAsking(false)} onLeave={() => setOpen(false)} />
      : <Button onClick={() => setAsking(true)}>Cancel</Button>}>
    <fieldset disabled={lock && asking}><Field label="Name" value={name} onInput={setName} /></fieldset>
  </Dialog>;
}
const need = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("not there"); return x; };
const input = () => need(root.querySelector("input"));
const show = (lock = false) => { act(() => { render(<Form lock={lock} />, root); }); input().focus(); };
const pressEscape = (repeat = false) => act(() => { need(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, repeat })); });
const button = (words: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === words);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });

it.each([false, true])("brings the keyboard to the answer that keeps the work, and Escape takes it back to the field (form switched off: %s)", async (lock) => {
  show(lock);
  for (let i = 0; i < 2; i++) {
    pressEscape();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Discard your changes?");
    expect(document.activeElement).toBe(button("Keep editing"));
    pressEscape(true); // the same press, held down
    expect(button("Discard")).toBeTruthy();
    pressEscape();
    await settle();
    expect(button("Discard")).toBeUndefined();
    expect(document.activeElement).toBe(input());
  }
});

it("goes back to the field when Keep editing is pressed, and Discard closes", async () => {
  show();
  pressEscape();
  act(() => { need(button("Keep editing")).click(); });
  await settle();
  expect(document.activeElement).toBe(input());
  pressEscape();
  act(() => { need(button("Discard")).click(); });
  expect(root.textContent).toBe("closed");
});
