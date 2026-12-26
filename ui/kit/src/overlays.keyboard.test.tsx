// @vitest-environment happy-dom
// The keyboard in and out of overlays: what Tab stops on and wraps between, where focus lands when a layer opens, and where it
// goes when the control it came from is gone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, type ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { Chip, Dialog, IconButton, Listbox, MenuItem, Popover, Segmented, Sheet, Skeleton, Tabs, ToastStack, focusToast, rovingNext, useFocusScope, useKeepFocus, type StackToast } from "./index";

const present = <T,>(v: T): NonNullable<T> => { if (v === null || v === undefined) throw new Error("expected a value"); return v as NonNullable<T>; };
let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  // happy-dom lays nothing out: everything has a box unless it says `data-no-box`.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (this: HTMLElement) { return (this.closest("[data-no-box]") ? [] : [{}]) as unknown as DOMRectList; });
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.remove(); vi.restoreAllMocks(); });

// biome-ignore lint/complexity/noUselessFragments: render() takes a vnode, and the children may be a list
const draw = (v: ComponentChildren) => act(() => { render(<>{v}</>, root); });
const tab = (shiftKey = false, init: KeyboardEventInit = { key: "Tab" }) => {
  const ev = new KeyboardEvent("keydown", { shiftKey, bubbles: true, cancelable: true, ...init });
  act(() => { (document.activeElement ?? document.body).dispatchEvent(ev); });
  return ev;
};
const press = (key: string, init: KeyboardEventInit = {}) => { const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }); act(() => { (document.activeElement ?? document.body).dispatchEvent(ev); }); return ev; };
const el = <T extends HTMLElement = HTMLElement>(sel: string) => present(document.querySelector<T>(sel));
const at = () => document.activeElement as HTMLElement | null;
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const close = () => el('[aria-label="Close"]');

describe("where a sheet starts", () => {
  const sheet = (start?: "footer", footer: ComponentChildren = <><button type="button" id="settings">Settings</button><button type="button" class="btn primary" id="open">Open</button></>) =>
    draw(<Sheet title="App" start={start} onClose={() => {}} footer={footer}><button type="button" id="far">Far down</button></Sheet>);

  it("goes to its body's first control, or to the footer's main button when the sheet is one to read", () => {
    sheet();
    expect(at()?.id).toBe("far");
    act(() => { render(null, root); });
    sheet("footer");
    expect(at()?.id).toBe("open");
  });
  it("still starts in the body when a sheet to read has nothing in its footer", () => {
    sheet("footer", <span>Installed</span>);
    expect(at()?.id).toBe("far");
  });
});

describe("Escape in a dialog", () => {
  it("closes with what was typed last, and asks the last drawn whether it may", () => {
    const closed = vi.fn();
    const Draft = ({ held }: { held: boolean }) => {
      const [text, setText] = useState("");
      return <Dialog title="T" canEscape={() => !held} onClose={() => closed(text)}><input id="t" value={text} onInput={(e) => setText(e.currentTarget.value)} /></Dialog>;
    };
    draw(<Draft held={false} />);
    act(() => { el<HTMLInputElement>("#t").value = "Friday"; el("#t").dispatchEvent(new Event("input", { bubbles: true })); });
    draw(<Draft held />);
    press("Escape");
    expect(closed).not.toHaveBeenCalled();
    draw(<Draft held={false} />);
    press("Escape");
    expect(closed.mock.calls).toEqual([["Friday"]]);
  });
});

describe("Tab inside a dialog", () => {
  it("wraps on Linux's unnamed Shift+Tab", () => {
    draw(<Dialog title="T" onClose={() => {}} footer={<button type="button" id="ok">OK</button>}>a</Dialog>);
    act(() => close().focus());
    expect(tab(true, { key: "Unidentified", code: "Tab" }).defaultPrevented).toBe(true);
    expect(at()?.id).toBe("ok");
  });

  it("reaches a disclosure, an editable, a player and a page that come last, and wraps from them", () => {
    // biome-ignore lint/a11y/useMediaCaption: a player with no sound, only its Tab stop is asked about
    const audio = <audio key="a" id="x" controls />;
    for (const last of [<details key="d"><summary id="x">More</summary><button type="button" id="inside">In</button></details>, <div key="e" id="x" contentEditable>t</div>,
      audio, <iframe key="f" id="x" title="p" />]) {
      draw(<Dialog title="T" onClose={() => {}}><button type="button" id="b">B</button>{last}</Dialog>);
      act(() => el("#b").focus());
      expect(tab().defaultPrevented, last.type as string).toBe(false); // the browser goes on to it
      act(() => close().focus());
      tab(true);
      expect(at()?.id, last.type as string).toBe("x");
      draw(null);
    }
  });

  it("does not count what a closed disclosure holds, and does once it is open", () => {
    const d = (open: boolean) => <Dialog title="T" onClose={() => {}}><details open={open}><summary id="s" tabIndex={0}>More</summary><button type="button" id="in">In</button></details></Dialog>;
    draw(d(false));
    act(() => el("#s").focus());
    expect(tab().defaultPrevented).toBe(true);
    expect(at()).toBe(close());
    draw(d(true));
    act(() => el("#s").focus());
    expect(tab().defaultPrevented).toBe(false);
  });

  it("treats a radio group as one stop at either end", () => {
    const group = <fieldset><input type="radio" name="g" id="r1" /><input type="radio" name="g" id="r2" checked /><input type="radio" name="g" id="r3" /></fieldset>;
    draw(<Dialog label="T"><button type="button" id="b">B</button>{group}</Dialog>);
    act(() => el("#r2").focus());
    expect(tab().defaultPrevented).toBe(true); // r3 is not after it: Tab would leave the dialog
    expect(at()?.id).toBe("b");
    tab(true);
    expect(at()?.id).toBe("r2"); // and Shift+Tab comes in at the chosen one
    draw(null);
    draw(<Dialog label="T">{group}<button type="button" id="b">B</button></Dialog>);
    act(() => el("#r2").focus());
    expect(tab(true).defaultPrevented).toBe(true);
    expect(at()?.id).toBe("b");
  });

  it("does not count a button in a disabled fieldset as the last one", () => {
    draw(<Dialog label="T"><button type="button" id="a">A</button><button type="button" id="b">B</button><fieldset disabled><button type="button">Off</button></fieldset></Dialog>);
    act(() => el("#b").focus());
    expect(tab().defaultPrevented).toBe(true);
    expect(at()?.id).toBe("a");
  });

  it("keeps focus that Tab brings out of an embedded page", () => {
    draw(<><button type="button" id="behind">Behind</button><Dialog label="T"><button type="button" id="a">A</button><iframe id="f" title="p" /></Dialog><button type="button" id="after">After</button></>);
    act(() => { el("#f").focus(); });
    expect(at()?.id).toBe("f");
    act(() => { window.dispatchEvent(new Event("blur")); });
    act(() => el("#after").focus());
    expect(at()?.id).toBe("a");
  });

  it("steps on inside the dialog from a menu opened in it", async () => {
    draw(<><button type="button" id="behind">Behind</button><Dialog title="T" onClose={() => {}}>
      <Listbox ariaLabel="Who" value="a" options={[{ value: "a", label: "A" }, { value: "b", label: "B" }]} onChange={() => {}} /><button type="button" id="next">Next</button></Dialog></>);
    act(() => el(".mini-listbox").focus());
    press("ArrowDown");
    await settle();
    expect(at()?.getAttribute("role")).toBe("option");
    tab();
    await settle(5);
    expect(document.querySelector(".mini-menu")).toBeNull();
    expect(at()?.id).toBe("next");
  });

  it("stays in the dialog when the menu's opener was its last control", async () => {
    draw(<><Dialog title="T" onClose={() => {}}><Listbox ariaLabel="Who" value="a" options={[{ value: "a", label: "A" }]} onChange={() => {}} /></Dialog><button type="button" id="after">After</button></>);
    act(() => el(".mini-listbox").focus());
    press("ArrowDown");
    await settle();
    tab();
    await settle(5);
    expect(at()).toBe(close());
  });
});

describe("a dialog in a frame that may not move its own focus yet", () => {
  // WebKit, for a frame from another origin that no key or pointer was pressed in: focus() does nothing.
  it("puts the keyboard where it starts with the first key, once", () => {
    const blocked = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(() => {});
    draw(<Dialog title="T" first=".df .btn.primary" footer={<button type="button" id="go" class="btn primary">Go</button>}><input id="one" /><input id="two" /></Dialog>);
    expect(document.activeElement).toBe(document.body);
    blocked.mockRestore();
    const press = (repeat = false) => act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, repeat })); });
    press(true); // still held from the press that opened it
    expect(document.activeElement).toBe(document.body);
    press();
    expect(at()?.id).toBe("go");
    act(() => el("#two").focus());
    press();
    expect(at()?.id).toBe("two");
  });

  it("asks for the place it starts at last, so the runtime sends the first key there and not to the panel", () => {
    const asked: Element[] = [];
    const blocked = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement) { asked.push(this); });
    draw(<Dialog title="T" onClose={() => {}} footer={<button type="button" id="cancel" class="btn">Cancel</button>}><input id="name" /></Dialog>);
    blocked.mockRestore();
    expect(asked.some((x) => x.matches(".mini-dialog"))).toBe(true);
    expect(asked.at(-1)?.id).toBe("name");
  });
});

describe("where focus lands when a dialog opens", () => {
  it("skips a field that is off or not shown", () => {
    draw(<Dialog label="T"><select disabled /><input type="hidden" /><details><summary>x</summary><input id="folded" /></details><button type="button" id="b">B</button></Dialog>);
    expect(at()?.id).toBe("b");
  });
  it("lands on the chosen radio and the chosen tab, not the first of them", () => {
    draw(<Dialog label="T"><input type="radio" name="g" /><input type="radio" name="g" id="r2" checked /></Dialog>);
    expect(at()?.id).toBe("r2");
    draw(null);
    draw(<Dialog label="T"><Tabs label="t" value="b" onChange={() => {}} items={[{ value: "a", label: "A" }, { value: "b", label: "B" }]} /></Dialog>);
    expect(at()?.textContent).toBe("B");
  });
});

describe("a dialog that opens while its form is still being read", () => {
  const Form = ({ read, footer = <><button type="button" id="cancel">Cancel</button><button type="button" class="btn primary" disabled>Save</button></> }: { read: boolean; footer?: ComponentChildren }) => (
    <Dialog title="T" onClose={() => {}} footer={footer}>{read ? <><p>Who takes it on</p><input id="name" /><button type="button">More</button></> : <div role="status" aria-label="Reading"><Skeleton /></div>}</Dialog>
  );
  beforeEach(() => { vi.spyOn(document, "hasFocus").mockReturnValue(true); });

  it("goes from Cancel to the first field once that is there", async () => {
    draw(<Form read={false} />);
    expect(at()?.id).toBe("cancel");
    draw(<Form read />); await settle();
    expect(at()?.id).toBe("name");
  });
  it("stays where the person went, or where they pressed a key", async () => {
    draw(<Form read={false} />);
    press("Shift");
    draw(<Form read />); await settle();
    expect(at()?.id).toBe("cancel");
    draw(null);
    draw(<Form read={false} />);
    act(() => close().focus());
    draw(<Form read />); await settle();
    expect(at()).toBe(close());
  });
  it("moves once: what is read later leaves the keyboard alone", async () => {
    draw(<Form read={false} />);
    draw(<Form read />); await settle();
    act(() => el("#cancel").focus());
    draw(<Form read={false} />); draw(<Form read />); await settle();
    expect(at()?.id).toBe("cancel");
  });
  it("stays on the footer when what was read has nothing to stop on, and takes nothing from a window in the back", async () => {
    const Note = ({ read }: { read: boolean }) => <Dialog label="T" onClose={() => {}} footer={<button type="button" id="ok">Close</button>}>{read ? <p>Only you.</p> : <Skeleton />}</Dialog>;
    draw(<Note read={false} />);
    draw(<Note read />); await settle();
    expect(at()?.id).toBe("ok");
    draw(null);
    // "Ask a poll" comes with an empty list: that is what to do there, not Close.
    const List = ({ read }: { read: boolean }) => <Dialog label="T" onClose={() => {}} footer={<><button type="button" id="ok">Close</button>{read && <button type="button" class="btn primary" id="ask">Ask</button>}</>}>{read ? <p>Nothing yet.</p> : <Skeleton />}</Dialog>;
    draw(<List read={false} />);
    draw(<List read />); await settle();
    expect(at()?.id).toBe("ask");
    draw(null);
    vi.mocked(document.hasFocus).mockReturnValue(false);
    draw(<Form read={false} />);
    draw(<Form read />); await settle();
    expect(at()?.id).toBe("cancel");
  });
});

describe("a long body with nothing to stop on", () => {
  const tall = (yes: boolean) => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(yes ? 900 : 100);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
  };
  it.each([["dialog", Dialog], ["sheet", Sheet]] as const)("can be focused to scroll it: %s", (_n, C) => {
    tall(true);
    draw(<C title="Terms" onClose={() => {}} footer={<button type="button" id="ok">OK</button>}>Long words</C>);
    const body = el(".db");
    expect(body.tabIndex).toBe(0);
    expect(body.getAttribute("aria-label")).toBe("Terms");
    act(() => close().focus());
    expect(tab().defaultPrevented).toBe(false);
  });
  it("is no stop when it fits or holds a control", () => {
    tall(true);
    draw(<Dialog title="T"><button type="button">B</button></Dialog>);
    expect(el(".db").hasAttribute("tabindex")).toBe(false);
    draw(null);
    tall(false);
    draw(<Dialog title="T">Short</Dialog>);
    expect(el(".db").hasAttribute("tabindex")).toBe(false);
  });
});

describe("focus after the opener has gone", () => {
  function List({ late = 0 }: { late?: number }) {
    const [rows, setRows] = useState(["one", "two", "three"]);
    const [ask, setAsk] = useState<string | null>(null);
    const drop = (r: string) => setRows((was) => was.filter((x) => x !== r));
    return (
      <div><button type="button" id="new">New</button>
        <ul>{rows.map((r) => <li key={r}><button type="button" class="open">{r}</button><button type="button" class="del" id={`del-${r}`} onClick={() => setAsk(r)}>Delete</button></li>)}</ul>
        {ask && <Dialog label="Delete?" footer={<button type="button" id="yes" onClick={() => { const r = ask; setAsk(null); if (late) setTimeout(() => drop(r), late); else drop(r); }}>Delete</button>}>Sure?</Dialog>}
      </div>
    );
  }
  const remove = (name: string) => { act(() => el(`#del-${name}`).focus()); act(() => el(`#del-${name}`).click()); expect(at()?.id).toBe("yes"); act(() => el("#yes").click()); };

  it("goes to the same button of the next row, then the one before, then what is left", async () => {
    draw(<List />);
    remove("two"); await settle();
    expect(at()?.id).toBe("del-three");
    remove("three"); await settle();
    expect(at()?.id).toBe("del-one");
    remove("one"); await settle();
    expect(at()?.id).toBe("new");
  });

  it("also when the row goes a moment after the dialog", async () => {
    draw(<List late={20} />);
    remove("one");
    expect(at()?.id).toBe("del-one");
    await settle(40);
    expect(at()?.id).toBe("del-two");
  });

  it("does not take focus that has moved somewhere else meanwhile", async () => {
    draw(<List late={20} />);
    remove("one");
    act(() => el("#new").focus());
    await settle(40);
    expect(at()?.id).toBe("new");
  });

  it("goes past an opener that turned itself off", async () => {
    const page = (open: boolean) => draw(<div><button type="button" id="buy" disabled={!open && bought}>Buy</button><button type="button" id="beside">Beside</button>{open && <Dialog label="T">x<button type="button">y</button></Dialog>}</div>);
    let bought = false;
    page(false);
    act(() => el("#buy").focus());
    page(true);
    bought = true;
    page(false); await settle();
    expect(at()?.id).toBe("beside");
  });

  it("a menu that deletes its own row leaves the keyboard on the next row's menu button", async () => {
    function Rows() {
      const [rows, setRows] = useState(["a", "b"]);
      const [open, setOpen] = useState<string | null>(null);
      return <ul>{rows.map((r) => <li key={r}><button type="button" class="more" id={`m-${r}`} onClick={() => setOpen(r)}>…</button></li>)}
        {open && <Popover x={1} y={1} onClose={() => setOpen(null)}><MenuItem onClick={() => { setRows((w) => w.filter((x) => x !== open)); setOpen(null); }}>Remove</MenuItem></Popover>}</ul>;
    }
    draw(<Rows />);
    act(() => el("#m-a").focus());
    act(() => el("#m-a").click());
    expect(at()?.textContent).toBe("Remove");
    act(() => at()?.click());
    await settle();
    expect(at()?.id).toBe("m-b");
  });

  it("useKeepFocus moves on from a control that is removed or turns off, and only then", async () => {
    function Notes({ items, off }: { items: string[]; off?: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useKeepFocus(ref);
      return <><div ref={ref}>{items.map((i) => <p key={i}><button type="button" id={i} disabled={off && i === "b"}>Dismiss</button></p>)}<button type="button" id="all">All</button></div><button type="button" id="out">Out</button></>;
    }
    draw(<Notes items={["a", "b", "c"]} />);
    act(() => el("#a").focus());
    draw(<Notes items={["b", "c"]} />); await settle();
    expect(at()?.id).toBe("b");
    draw(<Notes items={["b", "c"]} off />); await settle();
    expect(at()?.id).toBe("c");
    act(() => el("#out").focus());
    draw(<Notes items={["b"]} />); await settle();
    expect(at()?.id).toBe("out");
    act(() => { el("#b").focus(); el("#b").blur(); }); // a click on empty ground
    await settle();
    draw(<Notes items={[]} />); await settle();
    expect(at()).toBe(document.body);
  });

  it("useKeepFocus waits until the Enter that ended a name is over, or the same press would press the button beside it", async () => {
    function Named() {
      const ref = useRef<HTMLDivElement>(null), [naming, setNaming] = useState(true);
      useKeepFocus(ref);
      return <div ref={ref}>{naming && <input id="name" onKeyDown={(e) => { if (e.key === "Enter") setNaming(false); }} />}<button type="button" id="more">More</button></div>;
    }
    draw(<Named />);
    act(() => el("#name").focus());
    press("Enter");
    // Every microtask of the press has run by now, and the browser would send the rest of it to what has the keyboard.
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(document.querySelector("#name")).toBeNull();
    expect(at()?.id).not.toBe("more");
    await settle();
    expect(at()?.id).toBe("more");
  });

  it("a part inside that looks after the keyboard itself says where it goes, whichever of the two began first", async () => {
    function Panel({ older }: { older: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useKeepFocus(ref);
      useEffect(() => {
        const seen = new MutationObserver(() => { if (at() === document.body) el("#earlier").focus(); });
        seen.observe(el("#in"), { childList: true });
        return () => seen.disconnect();
      }, []);
      return <div ref={ref}><div id="in">{older ? <button type="button" key="back" id="back">Back</button> : <><button type="button" key="update">Update</button><button type="button" key="earlier" id="earlier">Earlier versions</button></>}</div></div>;
    }
    draw(<Panel older />);
    act(() => el("#back").focus());
    draw(<Panel older={false} />); await settle();
    expect(at()?.id).toBe("earlier");
  });

  it("a chip that only leaves once the server agreed hands the keyboard to the next chip", async () => {
    function Tokens() {
      const [c, setC] = useState(["a", "b"]);
      return <div>{c.map((x) => <Chip key={x} onRemove={() => setTimeout(() => setC((w) => w.filter((y) => y !== x)), 20)}>{x}</Chip>)}</div>;
    }
    draw(<Tokens />);
    act(() => el('[aria-label="Remove a"]').focus());
    act(() => el('[aria-label="Remove a"]').click());
    await settle(40);
    expect(at()?.getAttribute("aria-label")).toBe("Remove b");
  });
});

describe("a control that goes with its own press", () => {
  const Layer = ({ on, children }: { on?: () => void; children: ComponentChildren }) => <Dialog title="Hand over" onClose={on ?? (() => {})} footer={<button type="button" id="cancel">Cancel</button>}>{children}</Dialog>;

  it("leaves the keyboard on the nearest thing left in a dialog, a sheet and a panel beside the work", async () => {
    const more = (all: boolean) => <>{["a", "b"].map((i) => <button type="button" class="row" key={i} id={i}>{i}</button>)}{all ? <button type="button" class="row" key="c" id="c">c</button> : <button type="button" key="more" id="more">Show 1 more</button>}</>;
    function Side({ children }: { children: ComponentChildren }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusScope(ref, { trap: false });
      return <div ref={ref}>{children}</div>;
    }
    for (const In of [Layer, ({ children }: { children: ComponentChildren }) => <Sheet title="App" onClose={() => {}}>{children}</Sheet>, Side]) {
      draw(<In>{more(false)}</In>); await settle(45);
      act(() => el("#more").focus());
      draw(<In>{more(true)}</In>); await settle(45);
      expect(["b", "c"]).toContain(at()?.id);
      act(() => { render(null, root); });
    }
  });
  it("a button that is off while it works gets the keyboard back, and Cancel never does", async () => {
    const at2 = (busy: boolean, gone = false) => draw(<Layer><input id="name" />{gone ? <button type="button" id="open">Open it</button> : <button type="button" id="save" disabled={busy}>Save</button>}</Layer>);
    at2(false); await settle(45);
    act(() => el("#save").focus());
    at2(true); await settle(45);
    act(() => el("#save").blur()); // as an engine does that takes focus off a control turned off
    expect(at()?.id).not.toBe("cancel");
    at2(false); await settle(45);
    expect(at()?.id).toBe("save");
    at2(true); await settle(45);
    at2(true, true); await settle(45);
    expect(at()?.id).toBe("open");
  });
  it("somebody who went on by then stays where they are", async () => {
    const box = (busy: boolean) => draw(<Layer><input id="name" /><button type="button" id="save" disabled={busy}>Save</button></Layer>);
    box(false); await settle(45);
    act(() => el("#save").focus());
    box(true); await settle(45);
    act(() => el("#name").focus());
    box(false); await settle(45);
    expect(at()?.id).toBe("name");
  });
  it("a key still held down does not press what the keyboard was moved to", async () => {
    draw(<Layer><button type="button" class="row" key="a" id="a">a</button><button type="button" class="row" key="b" id="b">b</button></Layer>); await settle(45);
    act(() => el("#a").focus());
    draw(<Layer><button type="button" class="row" key="b" id="b">b</button></Layer>); await settle(45);
    expect(at()?.id).toBe("b");
    expect(press("Enter", { repeat: true }).defaultPrevented).toBe(true);
    expect(press("Enter").defaultPrevented).toBe(false);
  });
  it("lets what is inside go first, also from an effect", async () => {
    function Steps({ n }: { n: number }) {
      const box = useRef<HTMLDivElement>(null);
      useEffect(() => { if (n && at() === document.body) box.current?.querySelector<HTMLElement>("#undo")?.focus(); }, [n]);
      return <div ref={box}>{n ? <><button type="button" key="more" id="other">Other</button><button type="button" key="undo" id="undo">Undo</button></> : <button type="button" key="swap" id="swap">Swap</button>}</div>;
    }
    const step = (n: number) => draw(<Layer><Steps n={n} /></Layer>);
    step(0); await settle(45);
    act(() => el("#swap").focus());
    step(1); await settle(45);
    expect(at()?.id).toBe("undo");
  });
  it("closing the layer still gives the keyboard back to what opened it", async () => {
    const page = (open: boolean) => draw(<><button type="button" id="opener">Open</button>{open && <Layer><input id="name" /></Layer>}</>);
    page(false);
    act(() => el("#opener").focus());
    page(true); await settle(45);
    expect(at()?.id).toBe("name");
    page(false); await settle(45);
    expect(at()?.id).toBe("opener");
  });
});

describe("toasts", () => {
  it("a toast that leaves with the keyboard hands it back to where the person was", async () => {
    const t = (id: number): StackToast => ({ id, text: `t${id}`, actions: [{ label: `Undo ${id}`, run: () => {} }] });
    const page = (items: StackToast[]) => draw(<><button type="button" id="work">Work</button><ToastStack items={items} onDismiss={() => {}} /></>);
    page([t(1), t(2)]);
    act(() => el("#work").focus());
    const undo = (id: number) => present([...document.querySelectorAll<HTMLButtonElement>(".mini-toast button")].find((b) => b.textContent === `Undo ${id}`));
    act(() => undo(2).focus());
    page([t(1)]); await settle();
    expect(at()?.id).toBe("work");
    act(() => undo(1).focus());
    act(() => el("#work").focus()); // left on purpose: a toast that goes later moves nothing
    act(() => el("#work").blur());
    page([]); await settle();
    expect(at()).toBe(document.body);
  });

  const undo = (id: number, run = () => {}): StackToast => ({ id, text: `t${id}`, actions: [{ label: `Undo ${id}`, run }] });
  const stack = (items: StackToast[], o: Partial<Parameters<typeof ToastStack>[0]> = {}) =>
    draw(<><button type="button" id="work">Work</button><ToastStack items={items} onDismiss={() => {}} {...o} /></>);
  const go = (back?: () => void) => { let ok = false; act(() => { ok = focusToast(back); }); return ok; };

  it("focusToast goes to the newest toast's first action, folded behind another one too, and says when there is none", () => {
    stack([]);
    expect(go()).toBe(false);
    stack([undo(1), undo(2)]);
    act(() => el("#work").focus());
    expect(go()).toBe(true);
    expect(at()?.textContent).toBe("Undo 2");
    // A plain notice in front has nothing to press: the Undo folded behind it is what the person wants.
    stack([undo(1), { id: 3, text: "Synced" }]);
    act(() => el("#work").focus());
    expect(go()).toBe(true);
    expect(at()?.textContent).toBe("Undo 1");
    expect(at()?.closest("[inert]")).toBeNull();
    stack([{ id: 3, text: "Synced" }]);
    expect(go()).toBe(true);
    expect(at()?.getAttribute("aria-label")).toBe("Dismiss");
  });

  it("the key pressed in an app's frame goes to the app's own toast, which waits there, and the same key goes back", async () => {
    const ask = () => { const e = new CustomEvent("mini:toast", { cancelable: true }); act(() => { window.dispatchEvent(e); }); return e.defaultPrevented; };
    const gone = vi.fn();
    stack([]);
    expect(ask()).toBe(false); // the shell is asked instead
    stack([{ ...undo(1), duration: 60 }, { ...undo(2), duration: 60 }], { onDismiss: gone });
    act(() => el("#work").focus());
    expect(ask()).toBe(true);
    expect(at()?.textContent).toBe("Undo 2");
    await settle(700);
    expect(gone).not.toHaveBeenCalled();
    expect(ask()).toBe(true);
    expect(at()).toBe(el("#work"));
    await settle(700);
    expect(gone).toHaveBeenCalled();
  });

  it("focusToast never lands on a request's answer: on an Undo beside it, else on the request's card, and Escape leaves it", () => {
    const ask: StackToast = { id: "req:1", kind: "needs", text: "Allow?", dismissible: false, actions: [{ label: "Allow once", run: () => {} }] };
    stack([undo(1), ask]);
    act(() => el("#work").focus());
    go();
    expect(at()?.textContent).toBe("Undo 1");
    stack([ask]);
    act(() => el("#work").focus());
    go();
    expect(at()).toBe(el(".mini-toast"));
    press("Escape");
    expect(at()?.id).toBe("work");
    expect(document.querySelectorAll(".mini-toast")).toHaveLength(1);
  });

  it("a toast the shortcut went to waits, and Escape or its action gives the keyboard back once", async () => {
    const gone = vi.fn();
    const back = vi.fn(() => el("#work").focus());
    const timed = { ...undo(1), duration: 40 };
    const o = { pauseOnHover: true, onDismiss: (id: StackToast["id"]) => { gone(id); stack([], o); } };
    stack([timed], o);
    act(() => el("#work").focus());
    go(back);
    await settle(120);
    expect(gone).not.toHaveBeenCalled();
    press("Escape");
    await settle(200);
    expect(gone).toHaveBeenCalledWith(1);
    expect(back).toHaveBeenCalledTimes(1);
    expect(at()?.id).toBe("work");
    stack([undo(2, () => stack([], o))], o);
    go(back);
    await act(async () => { at()?.click(); });
    await settle();
    expect(back).toHaveBeenCalledTimes(2);
    expect(at()?.id).toBe("work");
  });

  it("the button the shortcut goes to says so, and only that one", () => {
    stack([undo(1), undo(2)], { goShortcut: "Ctrl+Shift+," });
    const said = [...document.querySelectorAll<HTMLElement>("[aria-keyshortcuts]")];
    expect(said.map((b) => b.textContent)).toEqual(["Undo 2"]);
    expect(said[0]?.getAttribute("aria-keyshortcuts")).toBe("Control+Shift+,");
    expect(said[0]?.title).toBe("Ctrl+Shift+, moves the keyboard here");
    stack([{ id: 3, text: "Synced" }], { goShortcut: "Ctrl+Shift+," });
    expect(el('[aria-label="Dismiss"]').getAttribute("aria-keyshortcuts")).toBe("Control+Shift+,");
  });
});

describe("tabs and segments", () => {
  const items = [{ value: "a", label: "A" }, { value: "b", label: "B" }, { value: "c", label: "C" }];
  it("rovingNext swaps the arrows right to left", () => {
    expect(rovingNext(items, "b", "ArrowLeft", true)?.value).toBe("c");
    expect(rovingNext(items, "b", "ArrowRight", true)?.value).toBe("a");
    expect(rovingNext(items, "b", "ArrowRight")?.value).toBe("c");
  });
  it.each([["Segmented", Segmented], ["Tabs", Tabs]] as const)("%s follows the eye right to left and leaves chords alone", (_n, C) => {
    const on = vi.fn();
    draw(<div><C label="t" items={items} value="b" onChange={on} /></div>);
    act(() => el('[role="tab"][aria-selected="true"]').focus());
    expect(press("ArrowLeft", { altKey: true }).defaultPrevented).toBe(false);
    expect(on).not.toHaveBeenCalled();
    el('[role="tablist"]').style.direction = "rtl";
    press("ArrowLeft");
    expect(on).toHaveBeenLastCalledWith("c");
  });
});

describe("a menu and what opened it", () => {
  function Rows() {
    const [moved, setMoved] = useState(false), [open, setOpen] = useState(false), [days, setDays] = useState(false);
    const row = <li key="a"><button type="button" id="more" onClick={() => setOpen(true)}>More for a</button></li>;
    return (
      <>
        <section>{!moved && <ul>{row}</ul>}</section>
        <section><ul>{moved && row}<li key="b"><IconButton icon="more" label="More for b" haspopup="menu" onClick={() => setOpen(true)} /></li></ul></section>
        <button type="button" id="open" onClick={() => setOpen(true)}>Open</button>
        {open && <Popover x={0} y={0} onClose={() => setOpen(false)}>{days
          ? <><MenuItem key="fri">Friday</MenuItem><MenuItem key="sat">Saturday</MenuItem></>
          : <><MenuItem onClick={() => { setOpen(false); setMoved(true); }}>Later</MenuItem><MenuItem onClick={() => setDays(true)}>Another day…</MenuItem></>}</Popover>}
      </>
    );
  }
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];

  it("keeps the keyboard when the row it was opened from goes to another group as the menu closes", async () => {
    draw(<Rows />);
    act(() => el("#more").focus());
    act(() => el("#more").click());
    await settle();
    expect(at()?.textContent).toBe("Later");
    act(() => items()[0]?.click());
    await settle();
    expect(at()?.textContent).toBe("More for a"); // the first button like it in the next group
  });

  it("keeps the keyboard when it shows other rows in place", async () => {
    draw(<Rows />);
    act(() => el("#open").focus());
    act(() => el("#open").click());
    await settle();
    act(() => items()[1]?.focus());
    act(() => items()[1]?.click());
    await settle();
    expect(at()?.textContent).toBe("Friday");
  });

  it("says on the opener whether it is open, for an app that does not", async () => {
    draw(<Rows />);
    const more = el('[aria-label="More for b"]');
    expect(more.getAttribute("aria-expanded")).toBe("false");
    act(() => { more.focus(); more.click(); });
    await settle();
    expect(more.getAttribute("aria-expanded")).toBe("true");
    act(() => { press("Escape"); });
    await settle();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(more.getAttribute("aria-expanded")).toBe("false");
  });
});
