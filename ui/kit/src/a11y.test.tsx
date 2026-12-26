// @vitest-environment happy-dom
// Kit accessibility and density: sheets are real modal dialogs, tabs follow the keyboard, fields keep their ids, every
// custom control has a focus ring, and the tokens give fingers bigger targets than mice.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { Checkbox, CollabStatusPill, Dialog, Field, IconButton, PeerCursor, PeerSelection, PresenceStack, Segmented, Sheet, Table, Tabs, Toggle, rovingNext, type CollabPeerLike, type CollabScopeLike } from "./index";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const must = <T,>(v: T | null | undefined): T => {
  if (v == null) throw new Error("expected the element to exist");
  return v;
};
const mount = (vnode: any) => act(() => { render(vnode, root); });
const key = (el: Element, k: string, o: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const tokens = readFileSync("src/tokens.css", "utf8");
const tactile = readFileSync("src/tactile.css", "utf8");

describe("Sheet", () => {
  function Host({ modal, scrim }: { modal?: boolean; scrim?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
      <div>
        <button type="button" id="opener" onClick={() => setOpen(true)}>Open</button>
        {open && <Sheet title="Bot settings" sub="Role and permissions" onClose={() => setOpen(false)} modal={modal} scrim={scrim} footer={<button type="button" id="save">Save</button>}><input id="name" /></Sheet>}
      </div>
    );
  }
  it("is a labelled modal dialog that takes focus, keeps Tab inside, closes on Escape and gives focus back", () => {
    mount(<Host />);
    const opener = must(root.querySelector<HTMLButtonElement>("#opener"));
    opener.focus();
    act(() => { opener.click(); });
    const sheet = must(root.querySelector<HTMLElement>(".mini-sheet"));
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(sheet.getAttribute("aria-label")).toBe("Bot settings");
    const sub = sheet.getAttribute("aria-describedby");
    expect(sub && document.getElementById(sub)?.textContent).toBe("Role and permissions");
    expect(document.activeElement?.id).toBe("name"); // the body's first control, not the close button
    root.querySelector<HTMLElement>("#save")!.focus();
    key(document.activeElement!, "Tab");
    expect(sheet.contains(document.activeElement)).toBe(true);
    key(document.activeElement!, "Escape");
    expect(root.querySelector(".mini-sheet")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
  it("a dialog reads out who will see what is typed, which stands above its first field", () => {
    mount(<Dialog title="Ask" sub="For the team" onClose={() => undefined}><p data-tells>Everyone here sees it.</p><input id="name" /></Dialog>);
    const ids = must(root.querySelector(".mini-dialog")?.getAttribute("aria-describedby")).split(" ");
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toEqual(["For the team", "Everyone here sees it."]);
    expect(document.activeElement?.id).toBe("name");
  });
  it("a side panel does the same, also for words that come once it is known who is here, and says nothing when there are none", () => {
    const at = (where?: string) => <Sheet title="Edit" onClose={() => undefined}>{where && <p id="who" data-tells>Everyone in {where} sees it.</p>}<input id="name" /></Sheet>;
    mount(at());
    expect(root.querySelector(".mini-sheet")?.hasAttribute("aria-describedby")).toBe(false);
    mount(at("Design"));
    expect(root.querySelector(".mini-sheet")?.getAttribute("aria-describedby")).toBe("who");
    mount(at());
    expect(root.querySelector(".mini-sheet")?.hasAttribute("aria-describedby")).toBe(false);
  });
  it("leaves the keyboard on a newer control that took it before the panel closed", () => {
    mount(<><button type="button" id="newer">Newer</button><Host modal={false} /></>);
    const opener = must(root.querySelector<HTMLButtonElement>("#opener"));
    opener.focus();
    act(() => { opener.click(); });
    const newer = must(root.querySelector<HTMLButtonElement>("#newer"));
    act(() => { newer.focus(); });
    key(newer, "Escape");
    expect(root.querySelector(".mini-sheet")).toBeNull();
    expect(document.activeElement).toBe(newer);
  });
  it("asks a dialog's mayRestore as it closes, and leaves the opener alone on false", () => {
    for (const same of [true, false]) {
      let shut = () => {};
      const Ask = () => {
        const [open, setOpen] = useState(false);
        shut = () => setOpen(false);
        return <div><button type="button" id="opener" onClick={() => setOpen(true)}>Open</button>{open && <Dialog title="Name" onClose={shut} mayRestore={() => same}><input id="name" /></Dialog>}</div>;
      };
      mount(<Ask />);
      const opener = must(root.querySelector<HTMLButtonElement>("#opener"));
      opener.focus();
      act(() => { opener.click(); });
      expect(document.activeElement?.id).toBe("name");
      act(() => { shut(); });
      expect(document.activeElement === opener).toBe(same);
      act(() => { render(null, root); });
    }
  });
  it("leaves Escape to the page while a mounted panel is inert and resumes on reveal", () => {
    let closed = 0;
    mount(<Sheet title="Sidebar" onClose={() => closed++}><input /></Sheet>);
    const panel = document.querySelector('[role="dialog"]')!;
    panel.setAttribute("inert", "");
    key(document.body, "Escape");
    expect(closed).toBe(0);
    panel.removeAttribute("inert");
    key(document.body, "Escape");
    expect(closed).toBe(1);
  });
  it("lets the input method handle Escape without dismissing the sheet", () => {
    mount(<Host />);
    const opener = must(root.querySelector<HTMLButtonElement>("#opener"));
    opener.focus();
    act(() => opener.click());
    const input = must(root.querySelector<HTMLInputElement>("#name"));
    input.value = "設計レビュー";
    const pressEscape = (composing: boolean, fallback = false) => {
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: composing });
      if (fallback) Object.defineProperty(event, "keyCode", { value: 229 });
      act(() => { input.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(false);
      expect(root.contains(input)).toBe(true);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe("設計レビュー");
    };
    pressEscape(true);
    pressEscape(false, true);
    key(input, "Escape");
    expect(root.querySelector(".mini-sheet")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
  it("can be a non-modal panel, and its scrim closes it", () => {
    mount(<Host modal={false} scrim />);
    act(() => { root.querySelector<HTMLButtonElement>("#opener")!.click(); });
    expect(root.querySelector(".mini-sheet")!.hasAttribute("aria-modal")).toBe(false);
    const scrim = must(root.querySelector<HTMLElement>(".mini-sheet-scrim"));
    expect(scrim.getAttribute("aria-hidden")).toBe("true");
    act(() => { scrim.click(); });
    expect(root.querySelector(".mini-sheet")).toBeNull();
  });
});

describe("Tabs and Segmented", () => {
  function Host({ seg }: { seg?: boolean }) {
    const [v, setV] = useState<"a" | "b" | "c">("a");
    const items = [{ value: "a" as const, label: "A" }, { value: "b" as const, label: "B" }, { value: "c" as const, label: "C" }];
    return seg ? <Segmented items={items} value={v} onChange={setV} label="Pick" /> : <Tabs items={items} value={v} onChange={setV} label="Sections" />;
  }
  it("tabs have one tab stop and follow arrow keys, Home and End", () => {
    mount(<Host />);
    const tabs = () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    key(tabs()[0], "ArrowRight");
    expect(tabs()[1].getAttribute("aria-selected")).toBe("true");
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, 0, -1]);
    key(tabs()[1], "End");
    expect(tabs()[2].getAttribute("aria-selected")).toBe("true");
    key(tabs()[2], "ArrowRight"); // wraps
    expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
    key(tabs()[0], "ArrowLeft");
    expect(tabs()[2].getAttribute("aria-selected")).toBe("true");
  });
  it("segmented controls take Home and End too", () => {
    mount(<Host seg />);
    const btn = () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(btn().map(b => b.tabIndex)).toEqual([0, -1, -1]);
    key(btn()[0], "End");
    expect(btn()[2].getAttribute("aria-selected")).toBe("true");
    expect(btn().map(b => b.tabIndex)).toEqual([-1, -1, 0]);
    key(btn()[2], "Home");
    expect(btn()[0].getAttribute("aria-selected")).toBe("true");
  });
  it.each([["ArrowRight", "b"], ["ArrowLeft", "c"]] as const)(
    "gives an unselected segmented group one unselected tab stop before %s", (direction, pick) => {
      const choices: string[] = [];
      function Mixed() {
        const [value, setValue] = useState("mixed");
        return <Segmented items={[{ value: "a", label: "A" }, { value: "b", label: "B" }, { value: "c", label: "C" }]}
          value={value} label="Mixed choice" onChange={next => { choices.push(next); setValue(next); }} />;
      }
      mount(<Mixed />);
      const buttons = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      expect(buttons.map(b => b.tabIndex)).toEqual([0, -1, -1]);
      expect(buttons.map(b => b.getAttribute("aria-selected"))).toEqual(["false", "false", "false"]);
      buttons[0].focus();
      expect(document.activeElement).toBe(buttons[0]);
      expect(choices).toEqual([]);
      key(buttons[0], direction);
      expect(choices).toEqual([pick]);
      expect(buttons.filter(b => b.tabIndex === 0).map(b => b.textContent)).toEqual([pick.toUpperCase()]);
      expect(buttons.find(b => b.getAttribute("aria-selected") === "true")?.textContent).toBe(pick.toUpperCase());
    },
  );
  it("rovingNext ignores other keys and empty lists", () => {
    expect(rovingNext([{ value: 1 }], 1, "Enter")).toBeUndefined();
    expect(rovingNext([], 1, "ArrowRight")).toBeUndefined();
  });
});

describe("fields and controls", () => {
  it("a field keeps its id across renders and points at its hint or error", () => {
    function Host() {
      const [v, setV] = useState("");
      return <Field label="Name" value={v} onInput={setV} hint="Up to 80 characters" error={v === "!" ? "No symbols" : undefined} />;
    }
    mount(<Host />);
    const input = must(root.querySelector<HTMLInputElement>("input"));
    const id = input.id;
    expect(root.querySelector("label")!.getAttribute("for")).toBe(id);
    expect(document.getElementById(input.getAttribute("aria-describedby")!)?.textContent).toBe("Up to 80 characters");
    act(() => { input.value = "!"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(input.id).toBe(id);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(input.getAttribute("aria-describedby")!)?.textContent).toBe("No symbols");
  });
  it("switches, checkboxes and toggle buttons expose state and a focus hook", () => {
    mount(<><Toggle on label="Quiet hours" /><Checkbox checked label="Read only" /><IconButton icon="note" label="Memory" pressed={false} active /></>);
    const sw = must(root.querySelector<HTMLElement>('[role="switch"]'));
    expect(sw.classList.contains("mini-switch")).toBe(true);
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(root.querySelector(".mini-check > input + .box")).not.toBeNull();
    const ib = must(root.querySelector<HTMLElement>('button[aria-label="Memory"]'));
    expect(ib.getAttribute("aria-pressed")).toBe("false");
    expect(ib.dataset.active).toBe("1");
  });
});

describe("Table selection", () => {
  type Row = { id: string };
  const rows: Row[] = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const columns = [{ key: "id", title: "Id", render: (r: Row) => r.id }];
  const trs = () => [...root.querySelectorAll("tbody tr")];
  it("announces the open row of a clickable table with aria-current, and only that row", () => {
    mount(<Table columns={columns} rows={rows} rowKey={(r) => r.id} label="Items" onRowClick={() => {}} selected={(r) => r.id === "b"} />);
    expect(trs().map(t => t.getAttribute("aria-current"))).toEqual([null, "true", null]);
  });
  it("moves aria-current to the row opened from the keyboard", () => {
    const opened: string[] = [];
    function Host() {
      const [sel, setSel] = useState("b");
      return <Table columns={columns} rows={rows} rowKey={(r) => r.id} label="Items" onRowClick={(r) => { opened.push(r.id); setSel(r.id); }} selected={(r) => r.id === sel} />;
    }
    mount(<Host />);
    key(trs()[1], "ArrowDown");
    expect(document.activeElement).toBe(trs()[2]);
    key(trs()[2], "Enter");
    expect(opened).toEqual(["c"]);
    expect(trs().map(t => t.getAttribute("aria-current"))).toEqual([null, null, "true"]);
  });
  it("adds no aria-current to a table people cannot open rows in", () => {
    mount(<Table columns={columns} rows={rows} rowKey={(r) => r.id} label="Items" selected={(r) => r.id === "b"} />);
    expect(trs().every(t => !t.hasAttribute("aria-current"))).toBe(true);
  });
  it("keeps the open row visible in forced colours", () => {
    expect(tokens).toMatch(/@media \(forced-colors:\s*active\)\s*\{\s*\.tbl tr\.sel td\s*\{[^}]*outline:\s*2px solid Highlight/);
  });
});

describe("density, contrast and motion tokens", () => {
  it("mouse density by default, finger targets under a coarse pointer, safe areas from env()", () => {
    expect(tokens).toMatch(/--hit:\s*28px/);
    // A coarse pointer, unless html says fine; or html[data-pointer="coarse"] (platform.ts, or a host).
    expect(tokens).toMatch(/@media \(pointer: coarse\)\s*\{\s*:root:not\(\[data-pointer="fine"\]\)\s*\{[^}]*--hit:\s*44px[^}]*--icon-hit:\s*40px[^}]*--menu-row:\s*40px/);
    expect(tokens).toMatch(/:root\[data-pointer="coarse"\] \{[^}]*--hit:\s*44px[^}]*--icon-hit:\s*40px[^}]*--menu-row:\s*40px/);
    for (const side of ["top", "right", "bottom", "left"]) expect(tokens).toContain(`--safe-${side}: env(safe-area-inset-${side}, 0px)`);
    expect(tokens).toMatch(/\.btn\{min-height:var\(--hit\)/);
    expect(tokens).toMatch(/\.ib\{width:var\(--icon-hit\);height:var\(--icon-hit\)/);
    expect(tokens).toMatch(/\.mi \{ min-height: var\(--menu-row\)/);
    expect(tactile).toMatch(/:root\[data-pointer="coarse"\] \.mk-swap-ib \{ min-width: var\(--icon-hit\)/);
  });
  it("forced colours, more contrast and reduced motion are all handled", () => {
    expect(tokens).toMatch(/@media \(forced-colors: active\)[\s\S]*outline: 2px solid Highlight !important/);
    expect(tokens).toMatch(/@media \(prefers-contrast: more\)/);
    expect(tokens).toMatch(/prefers-reduced-motion: reduce[\s\S]*\.mini-switch/);
    expect(tokens).toMatch(/\.mini-check > input:focus-visible \+ \.box/);
  });
  it("dialogs and sheets fit a phone screen", () => {
    expect(tokens).toMatch(/@media \(max-width: 560px\)[\s\S]*\.mini-sheet \{[^}]*bottom: 0[^}]*padding-bottom: var\(--bottom-inset\)/);
    expect(tokens).toMatch(/\.mini-dialog \{ --dlg-top: max\(calc\(12 \* var\(--dvh\)\), var\(--traffic-clear\)\);[^}]*max-height: min\(calc\(76 \* var\(--dvh\)\), calc\(100 \* var\(--dvh\) - var\(--dlg-top\) - 12px - var\(--bottom-inset\)\), calc\(100% - var\(--dlg-top\) - 12px - var\(--bottom-inset\)\)\)/);
  });
});

describe("collaboration indicators", () => {
  const scope: CollabScopeLike = { kind: "workspace", label: { workspace: "Design review" }, role: "guest", capabilities: { canRead: true, canWrite: false, canArrange: false, isPersonal: false } };
  const peers: CollabPeerLike[] = ["Asha", "Ben", "Chen", "Dee"].map((name, hue) => ({ id: name, name, role: "member", hue }));
  const INTERACTIVE = 'a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"]),[role="button"],[role="link"]';

  it("no interactive element is nested in another, in the pill, its popover or the stack", () => {
    mount(<><CollabStatusPill scope={scope} peers={peers} status="offline" onPersonalCopy={() => {}} onFork={() => {}} /><PresenceStack peers={peers} max={2} onOverflow={() => {}} /></>);
    act(() => { root.querySelector<HTMLButtonElement>(".collab-pill")!.click(); });
    const found = [...root.querySelectorAll(INTERACTIVE), ...document.querySelectorAll(`.collab-pop ${INTERACTIVE}`)];
    expect(found.length).toBeGreaterThanOrEqual(4); // the pill, +N, and the two popover actions
    for (const el of found) expect(el.querySelector(INTERACTIVE), el.outerHTML.slice(0, 80)).toBeNull();
    // The popover is a sibling surface in the overlay root, never inside the button that opens it.
    expect(root.querySelector(".collab-pill .collab-pop")).toBeNull();
    act(() => { root.querySelector<HTMLButtonElement>(".collab-pill")!.click(); });
    document.getElementById("mini-overlay-root")?.remove();
  });

  it("every decorative mark is hidden, every list item is in a list, and peers add no tab stops", () => {
    mount(<><PresenceStack peers={peers} /><PeerSelection peer={peers[0]!}><button type="button" id="card">Card</button></PeerSelection><PeerCursor peer={peers[1]!} x={4} y={4} /></>);
    for (const svg of root.querySelectorAll("svg")) expect(svg.getAttribute("aria-hidden")).toBe("true");
    for (const g of root.querySelectorAll(".peer-glyph")) expect(g.closest('[aria-hidden="true"]')).not.toBeNull();
    for (const li of root.querySelectorAll("li")) expect(li.parentElement!.tagName).toBe("UL");
    expect([...root.querySelectorAll(INTERACTIVE)].map((e) => e.id)).toEqual(["card"]);
    expect(root.querySelector('.peer-cursor')!.querySelector(INTERACTIVE)).toBeNull();
  });

  it("the collaboration styles handle forced colours and reduced motion", () => {
    expect(tokens).toMatch(/@media \(forced-colors: active\) \{\s*\.collab-pill, \.grip, \.snap-guide, \.peer-tag, \.peer-outline/);
    expect(tokens).toMatch(/:root\[data-motion="reduced"\] :is\(\.collab-pill[^)]*\.peer-cursor\) \{ transition: none !important; animation: none !important; \}/);
    expect(tokens).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion="full"\]\) :is\(\.collab-pill/);
  });
});
