// @vitest-environment happy-dom
// The liquid selection bar (Labs): which commands get a drop, what the bead says, and the bar itself over a selection:
// a colour drop that swells into colours and writes one edit, command drops that run as the menu runs them, More, Done,
// and no colour for people who can only read.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { commands, createRegistry, needsSelection, type Command, type CommandContext } from "../src/commands";
import { dropletLab, pickQuick, selectionCommands, selectionTitle, SelectionDroplet, type SelectionDropletProps } from "../src/SelectionDroplet";
import type { BoxShape, Doc, Shape, ShapeId } from "../src/model";

const rect = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const cmd = (id: string, o: Partial<Command> = {}): Command => ({ id, label: id, run: () => {}, ...o });
const docOf = (...shapes: [string, Shape][]) => new Map<ShapeId, Shape>(shapes.map(([id, s]) => [id as ShapeId, s])) as Doc;

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}

describe("the setting", () => {
  it("is on only when labsDroplet is true", () => {
    expect(dropletLab({ labsDroplet: true })).toBe(true);
    expect(dropletLab({ labsDroplet: "yes" })).toBe(false);
    expect(dropletLab(undefined)).toBe(false);
  });
});

describe("which commands", () => {
  it("offers the commands that act on the selection, not the ones that apply without it", () => {
    const reg = createRegistry<CommandContext>();
    reg.register(cmd("edit.duplicate", { enabled: needsSelection }));
    reg.register(cmd("view.fit"));
    const ctx: CommandContext = { selection: ["a" as ShapeId], readOnly: false, doc: docOf(["a", rect()]), presenting: false };
    expect(selectionCommands(ctx, reg).map((c) => c.id)).toEqual(["edit.duplicate"]);
  });

  it("gives drops to the commands used last, keeps them in one order, and puts the rest under More", () => {
    const list = ["edit.duplicate", "order.front", "order.back", "link.selection", "edit.delete", "test.noicon"].map((id) => cmd(id));
    const fresh = pickQuick(list, []);
    expect(fresh.quick.map((c) => c.id)).toEqual(["edit.duplicate", "order.front", "link.selection"]);
    expect(fresh.more.map((c) => c.id)).toEqual(["order.back", "edit.delete", "test.noicon"]);
    // Send to back and Delete used last: they take places, and the drops still sit in the usual order.
    const learnt = pickQuick(list, ["edit.delete", "order.back", "test.noicon"]);
    expect(learnt.quick.map((c) => c.id)).toEqual(["edit.duplicate", "order.back", "edit.delete"]);
    expect(learnt.more.map((c) => c.id)).toContain("test.noicon");
  });
});

describe("what the bead says", () => {
  it("names one shape, a count of one kind, or a count of shapes", () => {
    const doc = docOf(["a", rect()], ["b", rect()], ["s", rect({ kind: "sticky" })], ["t", rect({ kind: "text" })], ["u", rect({ kind: "text" })]);
    expect(selectionTitle(doc, ["s" as ShapeId])).toBe("Sticky note");
    expect(selectionTitle(doc, ["a", "b"] as unknown as ShapeId[])).toBe("2 rectangles");
    expect(selectionTitle(doc, ["t", "u"] as unknown as ShapeId[])).toBe("2 text boxes");
    expect(selectionTitle(doc, ["a", "s"] as unknown as ShapeId[])).toBe("2 shapes");
  });
});

describe("the bar over a selection", () => {
  const el = document.createElement("div");
  document.body.append(el);
  let off: (() => void)[] = [];
  beforeEach(() => {
    document.documentElement.setAttribute("data-motion", "reduced");
    off = [commands.register(cmd("edit.duplicate", { label: "Duplicate selection", enabled: needsSelection })), commands.register(cmd("test.other", { label: "Something else", enabled: needsSelection }))];
  });
  afterEach(() => {
    for (const f of off) f();
    for (const s of el.querySelectorAll(".stage")) { render(null, s); s.remove(); }
    document.documentElement.removeAttribute("data-motion");
  });

  const doc = docOf(["a", rect({ x: 100, y: 200 })]);
  const mount = (o: Partial<SelectionDropletProps> = {}) => {
    const stage = document.createElement("div");
    stage.className = "stage";
    el.append(stage);
    const props: SelectionDropletProps = {
      doc, bounds: (id) => doc.get(id) as BoxShape | undefined, selection: ["a" as ShapeId], vp: { x: 0, y: 0, zoom: 1 }, stageRef: { current: stage },
      readOnly: false, presenting: false, off: false, commit: vi.fn(() => true), recents: [], run: vi.fn(), clear: vi.fn(), ...o,
    };
    act(() => { render(<SelectionDroplet {...props} />, stage); });
    return { stage, props };
  };
  const names = (stage: HTMLElement) => [...stage.querySelectorAll('[role="toolbar"] button')].map((b) => b.getAttribute("aria-label") ?? b.textContent);

  it("splits into the colour, the selection's commands, More and Done, named for what was picked", () => {
    const { stage } = mount();
    const [colour, ...rest] = names(stage);
    expect(colour).toMatch(/^Colour: /);
    expect(rest).toEqual(["Duplicate selection", "More", "Done"]);
    expect(stage.querySelector(".droplet-bead")?.textContent).toBe("Rectangle");
    expect(stage.querySelector('[role="toolbar"]')?.getAttribute("aria-label")).toBe("Selection");
  });

  it("swells the colour drop into colours, and a pick is one edit", () => {
    const { stage, props } = mount();
    act(() => { stage.querySelector<HTMLButtonElement>(".droplet-drop")?.click(); });
    const rows = [...stage.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    expect(rows.length).toBe(6);
    expect(rows.filter((r) => r.getAttribute("aria-checked") === "true").length).toBe(1);
    const purple = rows.find((r) => r.textContent?.includes("Purple"));
    act(() => { purple?.click(); });
    expect(props.commit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(props.commit).mock.calls[0]).toEqual([[{ op: "update", id: "a", patch: { fill: "private", stroke: "private" } }]]);
  });

  it("runs a command drop as the menu does, lists the rest under More, and lets go with Done", () => {
    const { stage, props } = mount();
    act(() => { stage.querySelector<HTMLButtonElement>('button[aria-label="Duplicate selection"]')?.click(); });
    expect(vi.mocked(props.run).mock.calls[0]?.[0]?.id).toBe("edit.duplicate");
    act(() => { stage.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.click(); });
    const other = [...stage.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((r) => r.textContent?.includes("Something else"));
    act(() => { other?.click(); });
    expect(vi.mocked(props.run).mock.calls[1]?.[0]?.id).toBe("test.other");
    const done = [...stage.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button')].find((b) => b.textContent === "Done");
    act(() => { done?.click(); });
    expect(props.clear).toHaveBeenCalledTimes(1);
  });

  it("keeps keyboard focus when a More option goes away", async () => {
    const rejectRun = vi.fn(() => { throw new Error("Only option metadata is expected in this focus test"); });
    const removeOutside = commands.register(cmd("test.outside", { label: "Outside case", enabled: needsSelection, run: rejectRun }));
    const removeOwned = commands.register(cmd("test.owned", { label: "Owned case", enabled: needsSelection, run: rejectRun }));
    off.push(removeOutside, removeOwned);
    const { stage, props } = mount();
    const before = JSON.stringify([...props.doc]);
    const outside = document.createElement("button");
    outside.textContent = "Elsewhere";
    el.append(outside);
    const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a mounted Liquid control"); return v; };
    const more = need(stage.querySelector<HTMLButtonElement>('[role="toolbar"] button[aria-label="More"]'));
    const sheet = () => stage.querySelector<HTMLElement>('[role="menu"][aria-label="More for the selection"]');
    const row = (label: string) => need([...need(sheet()).querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === label));
    const key = (target: HTMLElement, name: string) => act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    });
    const open = () => act(async () => { more.focus(); more.click(); }); // Native button activation; no menu option activated.

    try {
      await open();
      const stable = row("Something else");
      expect(document.activeElement).toBe(stable);
      await key(stable, "ArrowDown");
      const first = row("Outside case");
      expect(document.activeElement).toBe(first);
      outside.focus();
      expect(document.activeElement).toBe(outside);
      await act(async () => removeOutside());
      expect(first.isConnected).toBe(false);
      expect(sheet()).not.toBeNull();
      expect(document.activeElement).toBe(outside);

      // An unchanged live sheet still has ordinary navigation and Escape to More.
      row("Owned case").focus();
      expect(document.activeElement).toBe(row("Owned case"));
      await key(row("Owned case"), "Escape");
      expect(sheet()).toBeNull();
      expect(document.activeElement).toBe(more);
      await open();
      const sameMenu = need(sheet());
      const remaining = row("Something else"), removed = row("Owned case");
      expect(document.activeElement).toBe(remaining);
      await key(remaining, "ArrowDown");
      expect(document.activeElement).toBe(removed);
      await act(async () => removeOwned());
      expect(removed.isConnected).toBe(false);
      expect(sheet()).toBe(sameMenu);
      expect(remaining.isConnected).toBe(true);
      expect(rejectRun).not.toHaveBeenCalled();
      expect(props.run).not.toHaveBeenCalled();
      expect(props.commit).not.toHaveBeenCalled();
      expect(props.clear).not.toHaveBeenCalled();
      expect(JSON.stringify([...props.doc])).toBe(before);
      expect(document.activeElement).toBe(remaining);
    } finally {
      outside.remove();
    }
  });

  it("returns only owned Colour focus when a different quick command retires the open sheet", async () => {
    const rejectRun = vi.fn(() => { throw new Error("Only command metadata withdrawal is expected"); });
    const removeOutside = commands.register(cmd("order.front", { label: "Fixture front", enabled: needsSelection, run: rejectRun }));
    const removeOwned = commands.register(cmd("diagram.children", { label: "Fixture children", enabled: needsSelection, run: rejectRun }));
    off.push(removeOutside, removeOwned);
    const { stage, props } = mount();
    const before = JSON.stringify([...props.doc]);
    const selected = [...props.selection];
    const outside = document.createElement("button");
    outside.textContent = "Elsewhere";
    el.append(outside);
    const need = <T,>(node: T | null): T => {
      if (node === null) throw new Error("Expected a mounted Colour control");
      return node;
    };
    const trigger = () => stage.querySelector<HTMLButtonElement>('[role="toolbar"] button[aria-label^="Colour: "]');
    const sheet = () => stage.querySelector<HTMLElement>('[role="menu"][aria-label="Colour"]');
    const front = () => stage.querySelector<HTMLButtonElement>('[role="toolbar"] button[aria-label="Fixture front"]');
    const children = () => stage.querySelector<HTMLButtonElement>('[role="toolbar"] button[aria-label="Fixture children"]');
    const colour = need(trigger());
    const open = async () => {
      await act(async () => { colour.focus(); colour.click(); });
      const swatch = need(need(sheet()).querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]'));
      expect(document.activeElement).toBe(swatch);
      return swatch;
    };

    try {
      expect(need(front()).isConnected).toBe(true);
      expect(need(children()).isConnected).toBe(true);
      const ordinary = await open();
      await act(async () => { ordinary.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      expect(sheet()).toBeNull();
      expect(document.activeElement).toBe(colour);

      const outsideVisit = await open();
      outside.focus();
      expect(document.activeElement).toBe(outside);
      await act(async () => removeOutside());
      expect(front()).toBeNull();
      expect(need(children()).isConnected).toBe(true);
      expect(sheet()).toBeNull();
      expect(outsideVisit.isConnected).toBe(false);
      expect(trigger()).toBe(colour);
      expect(colour.isConnected).toBe(true);
      expect(document.activeElement).toBe(outside);

      const owned = await open();
      await act(async () => removeOwned());
      expect(children()).toBeNull();
      expect(sheet()).toBeNull();
      expect(owned.isConnected).toBe(false);
      expect(trigger()).toBe(colour);
      expect(colour.isConnected).toBe(true);
      expect(rejectRun).not.toHaveBeenCalled();
      expect(props.run).not.toHaveBeenCalled();
      expect(props.commit).not.toHaveBeenCalled();
      expect(props.clear).not.toHaveBeenCalled();
      expect(props.selection).toEqual(selected);
      expect(JSON.stringify([...props.doc])).toBe(before);
      expect(document.activeElement).toBe(colour);
    } finally {
      outside.remove();
    }
  });

  it("offers no colour to people who can only read, and nothing while off", () => {
    const { stage } = mount({ readOnly: true });
    expect(names(stage)[0]).not.toMatch(/^Colour/);
    const quiet = mount({ off: true }).stage;
    expect(quiet.querySelector(".droplet")).toBeNull();
  });
});
