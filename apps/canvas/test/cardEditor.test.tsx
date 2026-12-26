// @vitest-environment happy-dom
// Changing a card (CardEditor.tsx): its own fields, a slider for a number its picture shows, and nothing written until it is kept.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CardFace } from "@mini/boardkit";
import { CardEditor, besideCard } from "../src/CardEditor";
import { editCard, slideOf, slideTo } from "../src/cards";
import type { BoxShape } from "../src/model";
import { rect } from "./fixtures/boards";

const limit = (o: Partial<CardFace> = {}): CardFace => ({ as: "part", id: "reader", kind: "limit", title: "Reader", value: "At most 8 connections", object: { is: "ports", count: 8, max: 12 }, ...o });

describe("a number the picture shows", () => {
  it("slides a count of plugs, a dial's limit, or the dial's value when it has no limit", () => {
    expect(slideOf(limit())).toEqual({ key: "count", now: 8, min: 0, max: 20, step: 1 });
    expect(slideOf(limit({ object: { is: "dial", value: 54, limit: 60 } }))).toEqual({ key: "limit", now: 60, min: 0, max: 100, step: 1 });
    expect(slideOf(limit({ object: { is: "dial", value: 5, max: 8 } }))).toMatchObject({ key: "value", now: 5, max: 8, step: 0.1 });
    for (const object of [undefined, { is: "drum" }, { is: "dial", value: "high" }, { is: "ports" }]) expect(slideOf(limit({ object }))).toBeUndefined();
  });
  it("changes the same number in the card's value, and only a whole number of it", () => {
    expect(slideTo(limit(), 4)).toEqual({ object: { count: 4 }, value: "At most 4 connections" });
    expect(slideTo(limit({ value: "At most 80 rows" }), 4)).toEqual({ object: { count: 4 } });
    expect(slideTo(limit({ value: "At most 1,500 ms", object: { is: "dial", value: 900, limit: 1500, max: 2000 } }), 1400).value).toBe("At most 1,400 ms");
    expect(slideTo(limit({ value: "1.8 of 8" }), 4).value).toBe("1.8 of 4");
    expect(slideTo(limit({ value: undefined }), 4)).toEqual({ object: { count: 4 } });
  });
});

let host: HTMLElement | undefined;
afterEach(() => { if (host) { render(null, host); host.remove(); host = undefined; } });
const open = (card: CardFace) => {
  const onSave = vi.fn(), onClose = vi.fn();
  host = document.createElement("div");
  document.body.append(host);
  const at = host;
  void act(() => { render(<CardEditor card={card} style={{}} onSave={onSave} onClose={onClose} />, at); });
  const field = (label: string) => {
    const l = [...at.querySelectorAll("label")].find((x) => x.textContent === label);
    const el = l && at.querySelector<HTMLInputElement>(`#${CSS.escape(l.htmlFor)}`);
    if (!el) throw new Error(`no field ${label}: ${[...at.querySelectorAll("label")].map((x) => x.textContent).join(", ")}`);
    return el;
  };
  const type = (label: string, v: string) => act(() => { const el = field(label); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const press = (key: string, el: Element = at.querySelector("form") as Element) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  const click = (name: string) => act(() => { [...at.querySelectorAll("button")].find((b) => b.textContent === name)?.click(); });
  const submit = () => act(() => { at.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  return { at, onSave, onClose, field, type, press, click, submit };
};

describe("CardEditor", () => {
  it("keeps only what was changed, and moves the number in the words with the slider", async () => {
    const e = open(limit({ note: "Reads by date" }));
    expect(e.at.querySelector("form")?.getAttribute("aria-label")).toBe("Change Limit card");
    await e.type("Number", "4");
    expect(e.field("Value").value).toBe("At most 4 connections");
    await e.submit();
    expect(e.onSave).toHaveBeenCalledWith({ value: "At most 4 connections", object: { count: 4 } });
    expect(e.onClose).toHaveBeenCalledTimes(1);
  });
  it("writes nothing on Escape, on Cancel, or when nothing changed", async () => {
    const e = open(limit());
    await e.type("Value", "At most 2");
    await e.press("Escape");
    await e.click("Cancel");
    expect(e.onClose).toHaveBeenCalledTimes(2);
    const same = open(limit());
    await same.submit();
    expect([e.onSave, same.onSave].map((f) => f.mock.calls.length)).toEqual([0, 0]);
  });
  it("keeps the change when the person presses somewhere else on the board", async () => {
    const e = open(limit());
    await e.type("Title", "Order reader");
    await act(() => { e.field("Title").dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(e.onSave).not.toHaveBeenCalled();
    await act(() => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(e.onSave).toHaveBeenCalledWith({ title: "Order reader" });
  });
  it("offers a step its words only, facts by name, and holds text to what an agent may write", async () => {
    const step = open({ as: "step", id: "s", title: "Send", state: "todo", n: 2 });
    expect([...step.at.querySelectorAll("label")].map((l) => l.textContent)).toEqual(["Title"]);
    const e = open(limit({ facts: { Cost: "$20", Time: "2 days" } }));
    await e.click("More fields");
    expect(e.field("Value").maxLength).toBe(32);
    await e.type("Cost", "$30");
    await e.submit();
    expect(e.onSave).toHaveBeenCalledWith({ facts: { Cost: "$30" } });
  });
  it("lays a change over the card as it is by then, so what the Agent wrote meanwhile stays", () => {
    const now = { ...rect({ w: 180, h: 200 }), card: limit({ facts: { Cost: "$7", Time: "2 days" }, object: { is: "ports", count: 8, max: 10 } }) } as BoxShape;
    const card = editCard(now, { facts: { Time: "3 days" }, object: { count: 4 } }).card as CardFace;
    expect(card).toMatchObject({ facts: { Cost: "$7", Time: "3 days" }, object: { is: "ports", count: 4, max: 10 } });
    expect((editCard(now, { facts: { Cost: "" } }).card as CardFace).facts).toEqual({ Time: "2 days" });
  });
  it("lets a step or an idea that is longer than a card's title be edited", async () => {
    const long = "Read the orders table and list every column that the monthly report uses";
    expect(open({ as: "step", id: "s", title: long, state: "todo" }).field("Title").maxLength).toBe(300);
    expect(open({ as: "thought", id: "t", kind: "idea", title: "Cache it", note: long }).field("Note").maxLength).toBe(300);
  });
  it("stays open with the words when the card is gone, and says so", async () => {
    const e = open(limit());
    e.onSave.mockReturnValue(false);
    await e.type("Value", "At most 2");
    await e.submit();
    expect(e.onClose).not.toHaveBeenCalled();
    expect(e.at.querySelector('[role="alert"]')?.textContent).toContain("no longer on the board");
    expect(e.field("Value").value).toBe("At most 2");
  });
});

describe("where the editor goes", () => {
  it("sits beside the card, on the side with room, and stays on the stage", () => {
    expect(besideCard({ x: 100, y: 80, w: 180 }, { w: 900, h: 700 })).toEqual({ left: 292, top: 80, maxHeight: 612 });
    expect(besideCard({ x: 600, y: 80, w: 180 }, { w: 900, h: 700 })).toEqual({ left: 328, top: 80, maxHeight: 612 });
    expect(besideCard({ x: -400, y: 900, w: 180 }, { w: 300, h: 700 })).toEqual({ left: 8, top: 380, maxHeight: 312 });
  });
  it("shows five fields first, the number among them, and the rest behind More fields", async () => {
    const e = open(limit({ note: "By date", facts: { Owner: "Ana", Cost: "$4", Region: "EU" } })), labels = () => [...e.at.querySelectorAll("label")].map((l) => l.textContent);
    expect(labels()).toEqual(["Title", "Value", "Number", "Note", "When"]);
    await e.click("More fields");
    expect(labels()).toEqual(["Title", "Value", "Number", "Note", "When", "Owner", "Cost", "Region"]);
    expect(document.activeElement).toBe(e.field("Owner"));
    await e.type("Cost", "$5"); await e.submit();
    expect(e.onSave).toHaveBeenCalledWith({ facts: { Cost: "$5" } });
  });
  it("offers no More fields when all fit", () => {
    expect(open(limit()).at.textContent).not.toContain("More fields");
  });
});
