import { describe, expect, it, vi } from "vitest";
import { type ComponentDef, createLiveSurface, createSurfaceStore, type JsonObject, LIMITS, type LiveOptions, type LiveSurface, type WholeSurface } from "./core";

const TRIP: WholeSurface & { wait: boolean; title: string } = {
  title: "Plan the trip", wait: true,
  dataModel: { to: "Oslo", nights: "2", rail: false, stops: [{ city: "Oslo", nights: 2 }, { city: "Bergen", nights: 1 }] },
  components: [
    { id: "root", component: "Column", children: ["lead", "to", "nights", "rail", "stops", "acts"] },
    { id: "lead", component: "Text", variant: "muted", text: "Two stops, by train where it goes." },
    { id: "to", component: "TextField", label: "Where to", value: { "@path": "/to" }, placeholder: "A city" },
    { id: "nights", component: "Select", label: "Nights", value: { "@path": "/nights" }, options: [{ value: "1", label: "One" }, { value: "2", label: "Two" }] },
    { id: "rail", component: "Checkbox", label: "Only trains", value: { "@path": "/rail" } },
    { id: "stops", component: "Table", columns: [{ key: "city", title: "City" }, { key: "nights", title: "Nights", align: "right" }], rows: { "@path": "/stops" } },
    { id: "acts", component: "Row", children: ["go", "no"] },
    { id: "go", component: "Button", kind: "primary", label: "Book it", action: { event: { name: "book", context: { to: { "@path": "/to" } } } } },
    { id: "no", component: "Button", label: "Not now", action: { event: { name: "no" } } },
  ],
};
const json = JSON.stringify(TRIP);
const at = (words: string, text = json) => {
  const i = text.indexOf(words);
  expect(i).toBeGreaterThan(-1);
  return text.slice(0, i + words.length);
};
const written = (text: string, options?: LiveOptions) => {
  const live = createLiveSurface(options);
  live.write(text);
  return live;
};
const part = (live: LiveSurface, id: string) => live.get("")?.components.get(id);
const ready = (live: LiveSurface, id: string) => live.get("")?.drawing?.ready.has(id) === true;
const rev = (live: LiveSurface, id: string) => live.get("")?.drawing?.revs.get(id) ?? 0;

describe("a surface while it is written", () => {
  it("shows each part as far as it goes", () => {
    const live = written(at("Plan the t"));
    expect([live.title, live.titleWhole, live.waits]).toEqual(["Plan the t", false, undefined]);
    live.write(json.slice(at("Plan the t").length, at("Two st").length));
    expect([live.title, live.titleWhole, live.waits]).toEqual(["Plan the trip", true, true]);
    expect(part(live, "root")?.children).toEqual(["lead"]);
    expect(part(live, "lead")).toEqual({ id: "lead", component: "Text", variant: "muted", text: "Two st" });
    expect(ready(live, "root")).toBe(true);
    expect(ready(live, "lead")).toBe(false);
    expect(live.phase).toBe("writing");
  });

  it("says a field is ready only once its whole part is there, and never says a surface is checked", () => {
    expect(ready(written(at('"Where to"')), "to")).toBe(false);
    expect(ready(written(at('"A city"')), "to")).toBe(false);
    expect(ready(written(at('"A city"}')), "to")).toBe(true);
    expect(written(json).get("")?.drawing).toMatchObject({ checked: false, stopped: false });
  });

  it("gives the whole surface at the end, however the text was cut, and is valid enough to draw at every cut", () => {
    for (const size of [1, 3, 11]) {
      const live = createLiveSurface();
      for (let i = 0; i < json.length; i += size) {
        live.write(json.slice(i, i + size));
        const now = live.get("");
        for (const c of now?.components.values() ?? []) {
          for (const id of [c.child, ...(Array.isArray(c.children) ? c.children : [])]) if (typeof id === "string") expect(now?.components.has(id)).toBe(true);
        }
      }
      expect([...(live.get("")?.components.values() ?? [])]).toEqual(TRIP.components);
      expect(live.get("")?.dataModel).toEqual(TRIP.dataModel);
    }
  });

  it("leaves out what is not in the catalog, or not of its kind, and what is not known yet", () => {
    const list = [
      { id: "root", component: "Column", children: ["a", "b", "c", "d", "root", "a"] },
      { id: "a", component: "Html", html: "<img src=x>" },
      { id: "b", component: "Text", text: "Hello", onclick: "alert(1)", variant: "shouting" },
      { id: "c", component: "TextField", label: "Name", value: "not bound" },
      { id: "d", component: "Progress", value: 12 },
    ];
    const live = written(JSON.stringify({ components: list }));
    expect(part(live, "root")?.children).toEqual(["b", "c", "d"]);
    expect(part(live, "b")).toEqual({ id: "b", component: "Text", text: "Hello" });
    expect(part(live, "c")).toEqual({ id: "c", component: "TextField", label: "Name" });
    expect(["b", "c", "d"].map((id) => ready(live, id))).toEqual([false, false, true]);
    expect(part(written(at('"value":1', JSON.stringify({ components: list }))), "d")).toEqual({ id: "d", component: "Progress" });
  });

  it("stands parts under each other until the outermost one comes, and holds back a row that would move", () => {
    const [root, ...rest] = TRIP.components;
    const text = JSON.stringify({ components: [...rest, root] });
    const live = written(at('"Only trains"', text));
    expect(part(live, "root")).toEqual({ id: "root", component: "Column", children: ["lead", "to", "nights", "rail"] });
    live.write(text.slice(at('"Only trains"', text).length));
    expect(part(live, "root")).toEqual(root);

    const spread = JSON.stringify({ components: [{ id: "root", component: "Row", justify: "between", children: ["a", "b"] }, { id: "a", component: "Text", text: "one" }, { id: "b", component: "Text", text: "two" }] });
    expect(part(written(at('"tw', spread)), "root")?.children).toEqual([]);
    expect(part(written(spread), "root")?.children).toEqual(["a", "b"]);
  });

  it("stops taking parts and text at the limits", () => {
    const many: ComponentDef[] = [{ id: "root", component: "Column", children: Array.from({ length: 260 }, (_, i) => `t${i}`) }];
    for (let i = 0; i < 260; i++) many.push({ id: `t${i}`, component: "Text", text: "x".repeat(i === 0 ? 5000 : 3) });
    const live = written(JSON.stringify({ components: many }));
    expect(live.get("")?.components.size).toBe(LIMITS.components);
    const long = written(`{"components":[{"id":"root","component":"Text","text":"${"x".repeat(9000)}`);
    expect((part(long, "root")?.text as string).length).toBe(LIMITS.text);
  });

  it("holds still when the text turns out not to be JSON", () => {
    const live = written(`${at("Two st")}\n@@@`);
    live.write('"},{"id":"zz"');
    expect(part(live, "lead")?.text).toBe("Two st");
    expect(live.phase).toBe("writing");
  });
});

describe("what the person types meanwhile", () => {
  it("is kept while the rest arrives, and goes into the checked surface", () => {
    const live = written(at('"A city"}'));
    expect(live.setData("", "/to", "Lyon")).toBe(true);
    live.write(json.slice(at('"A city"}').length));
    expect(live.get("")?.dataModel.to).toBe("Lyon");
    live.finish(TRIP);
    expect(live.phase).toBe("checked");
    expect(live.get("")?.dataModel).toEqual({ ...TRIP.dataModel, to: "Lyon" });
    expect(live.setData("", "/to", "Nice")).toBe(true);
    expect(live.get("")?.dataModel.to).toBe("Nice");
    expect(TRIP.dataModel.to).toBe("Oslo");
  });

  it("lies over data that comes after it", () => {
    const late = JSON.stringify({ components: TRIP.components, dataModel: TRIP.dataModel });
    const live = written(at('"A city"}', late));
    live.setData("", "/to", "Lyon");
    live.write(late.slice(at('"A city"}', late).length));
    expect(live.get("")?.dataModel).toEqual({ ...TRIP.dataModel, to: "Lyon" });
  });

  it("follows its field when the agent moved it, and is dropped when nothing takes it any more", () => {
    const typed = () => {
      const live = written(json);
      live.setData("", "/to", "Lyon");
      live.setData("", "/nights", "1");
      live.setData("", "/rail", true);
      return live;
    };
    const change = (id: string, def: Partial<ComponentDef>): WholeSurface => ({ ...TRIP, components: TRIP.components.map((c) => (c.id === id ? ({ ...c, ...def } as ComponentDef) : c)) });
    let live = typed();
    live.finish({ ...change("to", { value: { "@path": "/place" } }), dataModel: { ...TRIP.dataModel, place: "" } });
    expect(live.get("")?.dataModel).toMatchObject({ place: "Lyon", to: "Oslo", nights: "1", rail: true });
    live = typed();
    live.finish(change("nights", { options: [{ value: "2", label: "Two" }, { value: "3", label: "Three" }] }));
    expect(live.get("")?.dataModel).toMatchObject({ to: "Lyon", nights: "2" });
    live = typed();
    live.finish({ ...TRIP, components: TRIP.components.filter((c) => c.id !== "to").map((c) => (c.id === "root" ? { ...c, children: ["lead"] } : c)) });
    expect(live.get("")?.dataModel).toMatchObject({ to: "Oslo" });
  });
});

describe("written again, changed, stopped", () => {
  it("keeps what is drawn until each new part is whole, and marks only the parts that differ", () => {
    const live = written(at('"Only tr'));
    live.setData("", "/to", "Lyon");
    live.again();
    expect(live.phase).toBe("again");
    expect(part(live, "to")?.label).toBe("Where to");
    const next = json.replace("Two stops, by train", "Two stops by rail");
    live.write(at("by rail", next));
    expect(live.title).toBe("Plan the trip");
    expect(part(live, "lead")?.text).toBe("Two stops, by train where it goes.");
    live.write(next.slice(at("by rail", next).length));
    expect(part(live, "lead")?.text).toBe("Two stops by rail where it goes.");
    expect([rev(live, "lead"), rev(live, "to"), rev(live, "rail")]).toEqual([1, 0, 1]);
    expect(live.get("")?.dataModel.to).toBe("Lyon");
  });

  it("starts from the surface that it changes", () => {
    const prior = vi.fn((id: string) => (id === "ui_1" ? TRIP : undefined));
    const live = written('{"surfaceId":"ui_', { prior });
    expect(prior).not.toHaveBeenCalled();
    live.write('1","wait":true,"components":[{"id":"lead","component":"Text","text":"Now three');
    expect(live.changes).toBe("ui_1");
    expect(live.title).toBe("Plan the trip");
    expect(part(live, "lead")?.text).toBe("Two stops, by train where it goes.");
    expect(live.get("")?.components.size).toBe(TRIP.components.length);
    live.write('."}],"dataModel":{"to":"Pa');
    expect(part(live, "lead")?.text).toBe("Now three.");
    expect(live.get("")?.dataModel).toEqual(TRIP.dataModel);
    live.write('ris"}}');
    expect(live.get("")?.dataModel).toEqual({ to: "Paris" });
    expect(prior).toHaveBeenCalledTimes(1);
    expect(written('{"surfaceId":"other","wait"', { prior }).changes).toBeUndefined();
  });

  it("goes still when it is stopped, and takes nothing more", () => {
    const live = written(at('"A city"}'));
    live.stop();
    live.write(json.slice(at('"A city"}').length));
    live.finish(TRIP);
    live.again();
    expect(live.phase).toBe("stopped");
    expect(live.get("")?.drawing).toMatchObject({ checked: false, stopped: true });
    expect(live.setData("", "/to", "Lyon")).toBe(false);
    expect(part(live, "rail")).toBeUndefined();
  });

  it("draws at its own pace: many pieces, one redraw, and typing at once", () => {
    const frames: (() => void)[] = [];
    const live = createLiveSurface({ schedule: (f) => void frames.push(f) });
    const redraw = vi.fn();
    const off = live.subscribe(redraw);
    for (const c of json) live.write(c);
    expect([frames.length, redraw.mock.calls.length]).toEqual([1, 0]);
    frames.shift()?.();
    expect(redraw).toHaveBeenCalledTimes(1);
    live.setData("", "/to", "Lyon");
    expect(redraw).toHaveBeenCalledTimes(2);
    live.finish(TRIP);
    expect(redraw).toHaveBeenCalledTimes(3);
    off();
    live.setData("", "/to", "Nice");
    expect(redraw).toHaveBeenCalledTimes(3);
  });

  it("keeps the same data and parts while they do not change, so nothing is drawn twice", () => {
    const live = written(at('"Only tr'));
    const before = live.get("");
    live.write("ai");
    const after = live.get("");
    expect(after?.dataModel).toBe(before?.dataModel);
    expect(after?.components.get("to")).toBe(before?.components.get("to"));
    expect(after?.components.get("rail")).not.toBe(before?.components.get("rail"));
  });
});

it("a whole surface still goes through the store's own check, which is as strict as before", () => {
  const store = createSurfaceStore();
  const send = (components: unknown, dataModel: JsonObject = {}) => store.apply({ version: "1.0", createSurface: { surfaceId: "s", components, dataModel } } as never).ok;
  expect(send([{ id: "root", component: "Html" }])).toBe(false);
  expect(send(TRIP.components, TRIP.dataModel)).toBe(true);
});
