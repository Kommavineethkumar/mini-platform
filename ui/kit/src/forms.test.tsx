// @vitest-environment happy-dom
// What every form in Mini does with the keys, with a limit, with a wait and with a file: growing.ts, sendKey.ts, searchClear.ts,
// holdPress.ts, fileDrop.ts, iconChange.ts, and a note that is put away (useClosesUp in unfold.ts).
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptsFile, Banner, Button, Dialog, Field, FilePicker, IconButton, markActed, NumberField, Sheet, TextArea } from "./index";
import { lettersLeft } from "./growing";
import { HOLD } from "./holdPress";
import { modKey } from "./platform";
import { thrownAway } from "./toasts";

let root: HTMLElement;
const q = <T extends Element = HTMLElement>(sel: string): T => { const el = document.querySelector<T>(sel); if (!el) throw new Error(`missing ${sel}`); return el; };
const mount = (ui: preact.ComponentChild) => act(() => { render(ui, root); });
const mod = modKey() === "⌘" ? { metaKey: true } : { ctrlKey: true };
const key = (on: Element, k: string, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more });
  act(() => { on.dispatchEvent(e); });
  return e;
};
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("a text box near its limit", () => {
  it("says nothing until the last tenth, then counts, then says it is full", () => {
    expect(lettersLeft("", undefined)).toBe("");
    expect(lettersLeft("a".repeat(179), 200)).toBe("");
    expect(lettersLeft("a".repeat(180), 200)).toBe("20 characters left");
    expect(lettersLeft("a".repeat(199), 200)).toBe("1 character left");
    expect(lettersLeft("a".repeat(200), 200)).toBe("No room left");
    // A short limit still warns ten ahead, a long one not before a hundred.
    expect(lettersLeft("a".repeat(30), 40)).toBe("10 characters left");
    expect(lettersLeft("a".repeat(8_000), 10_000)).toBe("");
    expect(lettersLeft("a".repeat(9_900), 10_000)).toBe("100 characters left");
  });
  it("shows it level with the label, and tells a screen reader once, when it is full", () => {
    mount(<TextArea label="Notice" value={"a".repeat(35)} maxLength={40} />);
    expect(q(".mini-left").textContent).toBe("5 characters left");
    expect(q(".mini-left").getAttribute("aria-hidden")).toBe("true");
    expect(q('[role="status"]').textContent).toBe("");
    mount(<TextArea label="Notice" value={"a".repeat(40)} maxLength={40} />);
    expect(q('[role="status"]').textContent).toBe("No room left");
    mount(<TextArea label="Notice" value="short" maxLength={40} />);
    expect(document.querySelector(".mini-left")).toBeNull();
  });
  it("opens at its own rows and is told to grow", () => {
    mount(<TextArea label="Notes" value="" rows={2} />);
    const box = q<HTMLTextAreaElement>("textarea");
    expect(Number(box.rows)).toBe(2);
    expect(box.style.getPropertyValue("--rows")).toBe("2");
    expect(box.hasAttribute("data-grows")).toBe(true);
  });
});

describe("Ctrl+Enter or Command+Return in a text box", () => {
  const form = (sent: () => void, more: { disabled?: boolean; own?: boolean } = {}) => (
    <Dialog title="Say it" onClose={() => {}} footer={<><Button onClick={() => {}}>Cancel</Button><Button kind="primary" disabled={more.disabled} onClick={sent}>Send</Button></>}>
      <Field label="Title" value="" /><div role="presentation" onKeyDown={(e) => { if (more.own && e.key === "Enter") e.preventDefault(); }}><TextArea label="Words" value="" /></div>
    </Dialog>
  );
  it("presses the main button of the dialog, once however long it is held", () => {
    const sent = vi.fn();
    mount(form(sent));
    expect(key(q("textarea"), "Enter", mod).defaultPrevented).toBe(true);
    key(q("textarea"), "Enter", { ...mod, repeat: true });
    expect(sent).toHaveBeenCalledOnce();
  });
  it("leaves a plain Enter, a one-line box, a button that is off and an answer of the dialog's own alone", () => {
    const sent = vi.fn();
    mount(form(sent));
    expect(key(q("textarea"), "Enter").defaultPrevented).toBe(false);
    key(q("textarea"), "Enter", { ...mod, shiftKey: true });
    key(q("input"), "Enter", mod);
    mount(form(sent, { disabled: true }));
    key(q("textarea"), "Enter", mod);
    mount(form(sent, { own: true }));
    key(q("textarea"), "Enter", mod);
    expect(sent).not.toHaveBeenCalled();
  });
  it("works in a side sheet, and the button says the keys once the keyboard is in the box", () => {
    const sent = vi.fn();
    mount(<Sheet title="Task" onClose={() => {}} footer={<Button kind="primary" onClick={sent}>Save</Button>}><Field label="Name" value="" /><TextArea label="Notes" value="" /></Sheet>);
    const save = q<HTMLButtonElement>(".df .btn.primary");
    expect(save.title).toBe("");
    act(() => { q<HTMLTextAreaElement>("textarea").focus(); });
    expect(save.title).toMatch(/Enter|↵|⏎/);
    expect(save.getAttribute("aria-keyshortcuts")).toMatch(/Enter$/);
    key(q("textarea"), "Enter", mod);
    expect(sent).toHaveBeenCalledOnce();
  });
});

describe("a search box", () => {
  function Find({ close }: { close: () => void }) {
    const [v, setV] = useState("oma");
    return <Dialog title="Find" onClose={close}><Field ariaLabel="Find a name" icon="search" value={v} onInput={setV} /><p>{v}</p></Dialog>;
  }
  it("is one wherever it shows the glyph, and Escape empties it before it closes the dialog", () => {
    const close = vi.fn();
    mount(<Find close={close} />);
    const box = q<HTMLInputElement>("input");
    expect(box.type).toBe("search");
    key(box, "Escape");
    expect(q("p").textContent).toBe("");
    expect(close).not.toHaveBeenCalled();
    key(box, "Escape");
    expect(close).toHaveBeenCalledOnce();
  });
  it("on a page the app is asked first, and a box nobody answered for is emptied", () => {
    const heard = vi.fn((e: KeyboardEvent) => { if (e.key === "Escape") e.preventDefault(); });
    function Page({ own }: { own: boolean }) {
      const [v, setV] = useState("oma");
      return <div role="presentation" onKeyDown={own ? heard : undefined}><Field ariaLabel="Find" icon="search" value={v} onInput={setV} /></div>;
    }
    mount(<Page own />);
    key(q("input"), "Escape");
    expect(heard).toHaveBeenCalledOnce();
    expect(q<HTMLInputElement>("input").value).toBe("oma");
    mount(<Page own={false} />);
    key(q("input"), "Escape");
    expect(q<HTMLInputElement>("input").value).toBe("");
  });
  it("has one cross: its own, when the app draws one", () => {
    mount(<><Field ariaLabel="A" icon="search" value="x" trailing={<button type="button">Clear</button>} /><Field ariaLabel="B" icon="search" value="x" /><Field ariaLabel="C" icon="user" value="x" /></>);
    expect([...document.querySelectorAll("input")].map((i) => [i.type, i.hasAttribute("data-own-end")])).toEqual([["search", true], ["search", false], ["text", false]]);
  });
});

describe("the + and - of a number", () => {
  function Count({ max = 100 }: { max?: number }) {
    const [v, setV] = useState<number | null>(1);
    return <><NumberField label="Minutes" steppers min={0} max={max} value={v} onInput={setV} /><output>{v}</output></>;
  }
  const plus = () => q<HTMLButtonElement>('[aria-label="Increase"]');
  const down = () => act(() => { plus().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
  const up = () => act(() => { plus().dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
  const wait = (ms: number) => { for (let i = 0; i < ms; i += 5) act(() => { vi.advanceTimersByTime(5); }); };
  it("is one step for a press, and goes on while it is held", () => {
    vi.useFakeTimers();
    mount(<Count />);
    down(); wait(100); up(); act(() => { plus().click(); });
    expect(q("output").textContent).toBe("2");
    down(); wait(HOLD.wait + HOLD.step * 3 + 10);
    expect(q("output").textContent).toBe("6");
    up(); act(() => { plus().click(); });
    expect(q("output").textContent).toBe("6");
    wait(1000);
    expect(q("output").textContent).toBe("6");
    act(() => { plus().click(); });
    expect(q("output").textContent).toBe("7");
  });
  it("goes on when the press takes the focus from a field, and stops when the window loses it", () => {
    vi.useFakeTimers();
    mount(<><input aria-label="Name" /><Count /></>);
    const name = q<HTMLInputElement>('[aria-label="Name"]');
    act(() => { name.focus(); });
    down(); act(() => { plus().focus(); });
    expect(document.activeElement).toBe(plus());
    wait(HOLD.wait + HOLD.step * 3 + 10);
    expect(q("output").textContent).toBe("5");
    act(() => { window.dispatchEvent(new Event("blur")); }); wait(2000);
    expect(q("output").textContent).toBe("5");
  });
  it("stops at the last number, and when the pointer leaves", () => {
    vi.useFakeTimers();
    mount(<Count max={3} />);
    down(); wait(2000);
    expect(q("output").textContent).toBe("3");
    expect(plus().disabled).toBe(true);
    act(() => { q<HTMLButtonElement>('[aria-label="Decrease"]').click(); });
    down(); act(() => { plus().dispatchEvent(new PointerEvent("pointerleave")); }); wait(2000);
    expect(q("output").textContent).toBe("2");
  });
});

describe("Choose file", () => {
  const drag = (type: string, at: [number, number], files: File[] = [], types = ["Files"]) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { clientX: at[0], clientY: at[1], dataTransfer: { types, files, dropEffect: "" } });
    act(() => { document.body.dispatchEvent(e); });
    return e as Event & { dataTransfer: { dropEffect: string } };
  };
  const place = () => vi.spyOn(q(".mini-file"), "getBoundingClientRect").mockReturnValue({ left: 10, right: 210, top: 10, bottom: 40, width: 200, height: 30 } as DOMRect);
  it("knows which files a list asks for", () => {
    const csv = { name: "Bank.CSV", type: "text/csv" }, png = { name: "a.png", type: "image/png" };
    expect([acceptsFile(csv), acceptsFile(csv, ".csv,.txt"), acceptsFile(csv, "image/*"), acceptsFile(png, "image/*"), acceptsFile(png, "image/png"), acceptsFile(png, "image/jpeg, .pdf")]).toEqual([true, true, false, true, true, false]);
  });
  it("takes a file dropped on it, says where to while one is dragged, and keeps one that misses from opening", () => {
    const got = vi.fn();
    mount(<FilePicker label="Table" accept=".csv" onFiles={(f) => got(f.map((x) => x.name))} />);
    place();
    expect(drag("dragover", [500, 500]).dataTransfer.dropEffect).toBe("none");
    expect(q(".mini-file").dataset.drop).toBe("ready");
    expect(q(".mini-file-n").textContent).toBe("Drop it here");
    expect(drag("dragover", [50, 20]).dataTransfer.dropEffect).toBe("copy");
    expect(q(".mini-file").dataset.drop).toBe("over");
    const files = [new File(["a"], "a.csv"), new File(["b"], "b.csv")];
    expect(drag("drop", [500, 500], files).defaultPrevented).toBe(true);
    expect(got).not.toHaveBeenCalled();
    drag("drop", [50, 20], files);
    expect(got).toHaveBeenCalledExactlyOnceWith(["a.csv"]);
    expect(q(".mini-file").dataset.drop).toBeUndefined();
  });
  it("says so when the file is of another kind, and leaves dragged words alone", () => {
    const got = vi.fn();
    mount(<FilePicker label="Table" accept=".csv" onFiles={got} />);
    place();
    drag("drop", [50, 20], [new File(["a"], "a.png", { type: "image/png" })]);
    expect(got).not.toHaveBeenCalled();
    expect(q(".mini-file-n").textContent).toBe("That kind of file does not work here");
    expect(drag("dragover", [50, 20], [], ["text/plain"]).defaultPrevented).toBe(false);
  });
  it("does not answer twice inside a place that takes drops itself", () => {
    mount(<div data-own-drop=""><FilePicker label="Table" onFiles={() => {}} /></div>);
    place();
    expect(drag("dragover", [50, 20]).defaultPrevented).toBe(false);
  });
  it("two on one page both say that they take a file", () => {
    mount(<><FilePicker label="One" onFiles={() => {}} /><FilePicker label="Two" onFiles={() => {}} /></>);
    drag("dragover", [500, 500]);
    expect([...document.querySelectorAll<HTMLElement>(".mini-file")].map((e) => e.dataset.drop)).toEqual(["ready", "ready"]);
  });
});

describe("motion that answers a press", () => {
  const proto = (typeof SVGElement === "undefined" ? Element : Element).prototype as { animate?: unknown };
  const had = proto.animate;
  const played: { el: Element; frames: Keyframe[] }[] = [];
  beforeEach(() => {
    played.length = 0;
    proto.animate = function (this: Element, frames: Keyframe[]) { played.push({ el: this, frames }); return { cancel() {}, finished: Promise.resolve(), onfinish: null, oncancel: null }; };
  });
  afterEach(() => { proto.animate = had; });
  const icons = () => played.filter((p) => p.el.tagName.toLowerCase() === "svg");
  it("an icon that a press turned into another one comes in, and one that changes by itself does not", () => {
    mount(<IconButton icon="copy" label="Copy" />);
    expect(icons()).toHaveLength(0);
    const at = vi.spyOn(performance, "now");
    at.mockReturnValue(1e9);
    mount(<IconButton icon="check" label="Copied" />);
    expect(icons()).toHaveLength(0);
    markActed();
    mount(<IconButton icon="copy" label="Copy" />);
    expect(icons()).toHaveLength(1);
    expect(icons()[0]?.frames[0]?.transform).toBe("scale(.6)");
    mount(<Button icon="play">Play</Button>);
    played.length = 0;
    mount(<Button icon="pause">Pause</Button>);
    expect(icons()).toHaveLength(1);
  });
  it("a note put away leaves a fading copy, and what was under it comes up", async () => {
    let gone = false;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const y = this.className?.includes?.("mini-banner") ? 0 : this.id === "under" ? (gone ? 0 : 60) : 0;
      return { left: 0, top: y, right: 300, bottom: y + 50, width: 300, height: 50, x: 0, y } as DOMRect;
    });
    function Page() {
      const [on, setOn] = useState(true);
      return <div>{on && <Banner title="Saved elsewhere" onDismiss={() => { gone = true; setOn(false); }} />}<p id="under">The page</p></div>;
    }
    mount(<Page />);
    await act(async () => { q<HTMLButtonElement>('[aria-label="Dismiss"]').click(); });
    await act(async () => {});
    expect(played.some((p) => p.el.id === "under" && String(p.frames[0]?.transform ?? "").includes("60"))).toBe(true);
    expect(played.some((p) => p.el.hasAttribute("data-exit") && p.el.classList.contains("mini-banner"))).toBe(true);
  });
});

it("a message is put away by a long pull or a quick flick, not by a short slow one or one that turned back", () => {
  expect([thrownAway(90, 0), thrownAway(-90, 0), thrownAway(30, 0.8), thrownAway(-30, -0.8), thrownAway(30, 0.1), thrownAway(30, -0.8), thrownAway(8, 2)]).toEqual([true, true, true, true, false, false, false]);
});
