// @vitest-environment happy-dom
// Fields by hand (docs/design/builder-fields.md): the rows and their keys, the panel beside the app, and a list of one's own on Start.
import { h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FieldRow, newRow } from "../src/core/fieldRows";
import { composeApp } from "../src/core/ready/compose";
import { TRADE } from "../src/core/ready/trade";
import { WORK } from "../src/core/ready/work";
import { FieldRows } from "../src/ui/FieldRows";
import { FieldsPanel, type StageFields } from "../src/ui/FieldsPanel";
import { StartScreen } from "../src/ui/StartScreen";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const all = () => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")];
const button = (name: string) => all().find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name || b.textContent?.trim().startsWith(name)) as HTMLButtonElement;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`No "${name}"`); await act(async () => { b.click(); }); await wait(); };
const field = (name: string) => root.querySelector(`input[aria-label="${name}"]`) as HTMLInputElement;
const type = (el: HTMLInputElement, v: string) => act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const key = (el: Element, k: string, alt = false) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, altKey: alt, bubbles: true, cancelable: true })); });
const at = () => document.activeElement?.getAttribute("aria-label");
const names = () => [...root.querySelectorAll<HTMLInputElement>(".bd-row-line input")].map((i) => i.value);

describe("the rows", () => {
  function Rows({ first }: { first: FieldRow[] }) { const [rows, set] = useState<readonly FieldRow[]>(first); return <FieldRows rows={rows} onChange={set} label="Fields" />; }
  const show = (first: FieldRow[]) => act(async () => { render(<Rows first={first} />, root); });
  it("are gone through, added, moved and taken away with the keyboard, which stays on what was moved", async () => {
    await show([newRow("Name"), newRow("Phone"), newRow("Email", "email")]);
    field("Name of field 1").focus();
    await key(field("Name of field 1"), "Enter");
    expect(at()).toBe("Name of field 2");
    await key(field("Name of field 2"), "ArrowUp", true);
    expect(names()).toEqual(["Phone", "Name", "Email"]);
    expect((document.activeElement as HTMLInputElement).value).toBe("Phone");
    expect(root.querySelector("[role=status]")?.textContent).toBe("Phone is now 1 of 3");
    await key(field("Name of field 3"), "Enter");
    expect(names()).toEqual(["Phone", "Name", "Email", ""]);
    expect(at()).toBe("Name of field 4");
    await press("More for field 4");
    await press("Remove");
    expect((document.activeElement as HTMLInputElement).value).toBe("Email");
  });
  it("ask for what is not always wanted under More, and only where it makes sense", async () => {
    await show([newRow("Code"), newRow("Done", "yesno")]);
    await press("More for Code");
    await press("No two the same");
    expect(root.textContent).toContain("No two the same");
    await press("More for Done");
    expect(button("Must be filled in")).toBeUndefined();
  });
  it("take the kind the name of a new line says, until one is picked, and leave the first line and an app's own fields alone", async () => {
    const kinds = () => [...root.querySelectorAll<HTMLSelectElement>(".bd-row-line select")].map((x) => x.value);
    await show([newRow("Name"), newRow(), newRow(), { id: "seen", label: "Seen", type: "text" }]);
    await type(field("Name of field 2"), "Next watering date");
    await type(field("Name of field 3"), "Price");
    expect(kinds()).toEqual(["text", "date", "number", "text"]);
    await type(field("Name of field 2"), "Next watering date palm");
    expect(kinds()[1]).toBe("text");
    const pick = root.querySelectorAll<HTMLSelectElement>(".bd-row-line select")[2] as HTMLSelectElement;
    await act(async () => { pick.value = "text"; pick.dispatchEvent(new Event("change", { bubbles: true })); });
    await type(field("Name of field 3"), "Price paid");
    await type(field("Name of field 3"), "Total price");
    await type(field("Name of field 1"), "Due date");
    await type(field("Name of field 4"), "Due date");
    expect(kinds()).toEqual(["text", "text", "text", "text"]);
  });
  it("give a choice its words, one to a line", async () => {
    await show([newRow("Stage", "choice", ["New", "Won"])]);
    await press("Change the words of Stage");
    expect(at()).toBe("Word 1 of Stage");
    await key(field("Word 1 of Stage"), "Enter");
    expect(at()).toBe("Word 2 of Stage");
    await type(field("Word 2 of Stage"), "Talk|ing<b>");
    await key(field("Word 2 of Stage"), "ArrowDown", true);
    expect([...root.querySelectorAll<HTMLInputElement>(".bd-words input")].map((i) => i.value)).toEqual(["New", "Won", "Talkingb"]);
    await press("Done");
    expect(root.textContent).toContain("New, Won, Talkingb");
  });
});

describe("the panel", () => {
  const html = composeApp(WORK.find((s) => s.id === "customers") as (typeof WORK)[number]).html;
  const open = async (over: Partial<StageFields> = {}) => {
    const got = { onKeep: vi.fn(), onAsk: vi.fn(), show: vi.fn(), dirty: vi.fn(), onClose: vi.fn() };
    const fields: StageFields = { html, pages: () => [html], onKeep: async () => {}, onAsk: got.onAsk, ...over };
    await act(async () => { render(<FieldsPanel fields={fields} nudge={0} show={got.show} dirty={got.dirty} onKeep={got.onKeep} onClose={got.onClose} />, root); });
    return got;
  };
  it("shows a change on the app, and keeps all of them as one step", async () => {
    const got = await open();
    expect(button("Keep").disabled).toBe(true);
    await press("Add a field");
    await type(field("Name of field 9"), "Birthday");
    await type(field("Name of field 4"), "Mobile");
    expect(root.textContent).toContain("Was Phone. What people put in stays.");
    await wait(300);
    expect(got.show.mock.lastCall?.[0]).toContain('"labels": {"phone":"Mobile"}');
    expect(got.dirty).toHaveBeenLastCalledWith(true);
    await press("Keep");
    expect(got.onKeep).toHaveBeenCalledWith(expect.stringContaining('"birthday": "date"'), "Change what it keeps: rename Phone to Mobile in customers, add Birthday in customers");
    expect(got.onClose).toHaveBeenCalled();
  });
  it("keeps a list away from the person's other apps with one switch, also in an app that draws its fields itself", async () => {
    const got = await open();
    expect(root.querySelector(".bd-fields-offer")?.textContent).toMatch(/^Your other apps can use theseThe name, .* of each customer\. Mini asks you about each app first\.$/);
    await press("Your other apps can use its customers");
    expect(root.querySelector(".bd-fields-offer")?.textContent).toContain("Only this app has its customers.");
    await press("Keep");
    expect(got.onKeep).toHaveBeenCalledWith(expect.stringContaining('"shareData": false'), "Change what it keeps: keep customers away from your other apps");
    render(null, root);
    const own = '<script type="application/json" data-mini-tables>{"visits":{"one":"visit","many":"visits","shareData":false,"fields":{"place":"text!"}}}</script><script>mini.table("visits")</script>';
    const other = await open({ html: own });
    expect(button("Write it")).toBeTruthy();
    await press("Your other apps can use its visits");
    await press("Keep");
    expect(other.onKeep).toHaveBeenCalledWith(expect.not.stringContaining("shareData"), "Change what it keeps: let your other apps use visits");
    expect(other.onAsk).not.toHaveBeenCalled();
  });
  it("says what happens by itself, and takes one away, also in an app that draws its fields itself", async () => {
    const desk = composeApp(WORK.find((s) => s.id === "desk") as (typeof WORK)[number]).html;
    const got = await open({ html: desk });
    const list = () => root.querySelector(".bd-fields-acts")?.textContent;
    expect(list()).toContain("When Status becomes In progressTaken by: whoever changed it, if empty");
    await type(field(`Name of field ${names().indexOf("Taken by") + 1}`), "Whose");
    expect(list()).toContain("Whose: whoever changed it");
    await press("Remove: When Status becomes In progress");
    expect(list()).toBeUndefined();
    expect(document.activeElement?.className).toContain("bd-fields");
    await press("Keep");
    expect(got.onKeep).toHaveBeenCalledWith(expect.not.stringContaining('"rules": {'), expect.stringContaining("do nothing by itself when Status becomes In progress"));
    render(null, root);
    const own = '<script type="application/json" data-mini-tables>{"deals":{"one":"deal","many":"deals","rules":{"stage: Won":{"next":"Send it","due":"in 3 days"},"stage: Lost":{"due":""}},"fields":{"name":"text!","stage":"choice: New | Won | Lost","next":"text","due":"date"}}}</script><script>mini.table("deals")</script>';
    const other = await open({ html: own });
    expect(list()).toContain("When Stage becomes WonNext: Send itDue: 3 days later");
    await press("Remove: When Stage becomes Won");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove: When Stage becomes Lost");
    await press("Keep");
    expect(other.onKeep).toHaveBeenCalledWith(expect.stringContaining('"rules": {"stage: Lost":{"due":""}}'), "Change what it keeps: do nothing by itself when Stage becomes Won");
    expect(other.onAsk).not.toHaveBeenCalled();
  });
  it("puts the app back on Cancel, and closes on Escape only while nothing is changed", async () => {
    const got = await open();
    await type(field("Name of field 4"), "Mobile");
    await key(field("Name of field 4"), "Escape");
    expect(got.onClose).not.toHaveBeenCalled();
    await press("Cancel");
    expect(got.show).toHaveBeenLastCalledWith(null);
    expect(got.onKeep).not.toHaveBeenCalled();
    expect(got.onClose).toHaveBeenCalledTimes(1);
  });
  it("hides a field, says what people would stop seeing, and shows it again", async () => {
    await open({ live: html });
    await press("More for Phone");
    await press("Hide");
    expect(names()).not.toContain("Phone");
    expect(root.textContent).toContain("The phone of each customer");
    await press("Show Phone again");
    expect(names()).toContain("Phone");
    expect(button("Keep").disabled).toBe(false);
    await press("More for Name");
    expect(button("Hide").disabled).toBe(true);
  });
  it("does not keep a row that does not work, and says why", async () => {
    const got = await open();
    await type(field("Name of field 4"), "Email");
    await press("Keep");
    expect(got.onKeep).not.toHaveBeenCalled();
    expect(root.textContent).toContain("There is a field with this name already.");
  });
  it("writes the change in the chat for an app that draws its fields its own way", async () => {
    const own = html.replace("keeps(table).lines(r, about.facts)", "[]");
    const got = await open({ html: own });
    await press("Add a field");
    await type(field("Name of field 9"), "Birthday");
    await press("Write it");
    expect(got.onAsk).toHaveBeenCalledWith("Add a field “Birthday” to customers, of the kind date.");
    expect(got.show).not.toHaveBeenCalledWith(expect.any(String));
  });
});

describe("a field that is worked out from others", () => {
  const html = composeApp(TRADE.find((s) => s.id === "stock") as (typeof TRADE)[number]).html;
  const open = async (over: Partial<StageFields> = {}) => {
    const got = { onKeep: vi.fn(), onAsk: vi.fn(), show: vi.fn() };
    await act(async () => { render(<FieldsPanel fields={{ html, pages: () => [html], onKeep: async () => {}, onAsk: got.onAsk, ...over }} nudge={0} show={got.show} dirty={vi.fn()} onKeep={got.onKeep} onClose={vi.fn()} />, root); });
    return got;
  };
  const menu = (name: string) => root.querySelector(`select[aria-label="${name}"]`) as HTMLSelectElement;
  const words = (name: string) => [...menu(name).options].map((o) => o.text);
  const pick = async (name: string, word: string) => { const s = menu(name); const o = [...s.options].find((x) => x.text === word); if (!o) throw new Error(`No "${word}" in ${words(name)}`); await act(async () => { s.value = o.value; s.dispatchEvent(new Event("change", { bubbles: true })); }); await wait(); };
  const add = async (name: string) => { await press("Add a field"); await type([...root.querySelectorAll<HTMLInputElement>(".bd-row-line input")].at(-1) as HTMLInputElement, name); await pick(`Kind of ${name}`, "Worked out"); };
  it("is picked from what is there, tried on a record, and kept", async () => {
    const got = await open();
    await add("Worth");
    expect(at()).toBe("First part of Worth");
    expect(root.textContent).toContain("For example:");
    await pick("Second part of Worth", "Price");
    expect(root.textContent).toContain("For example: 24 × 6.5 = 156");
    expect(words("Second part of Worth")).toEqual(["Choose a field", "In stock", "Low at", "Price", "A number"]);
    await press("Done");
    expect(at()).toBe("Change how Worth is worked out: In stock times Price");
    await wait(300);
    await press("Keep");
    expect(got.onKeep).toHaveBeenCalledWith(expect.stringContaining('"worth": "worked: inStock times price"'), "Change what it keeps: add Worth, worked out");
  });
  it("takes a number, and gives the keyboard to its box", async () => {
    await open();
    await add("Double");
    await pick("Second part of Double", "A number");
    expect(at()).toBe("The number in Double");
    expect(root.textContent).toContain("Type a number, like 12 or 0.2.");
    await type(field("The number in Double"), "2,5");
    expect(root.textContent).toContain("For example: 24 × 2.5 = 60");
  });
  it("says so when two go round in a circle, and does not keep that", async () => {
    const got = await open();
    await add("Worth");
    await add("Tax");
    await pick("First part of Tax", "Worth");
    await pick("First part of Worth", "Tax");
    expect(root.textContent).toContain("This and “Tax” are worked out from each other, so neither has an answer.");
    await press("Keep");
    expect(got.onKeep).not.toHaveBeenCalled();
  });
  it("keeps a field it uses from being hidden, and says why", async () => {
    await open();
    await add("Worth");
    await pick("Second part of Worth", "Price");
    await press("More for Price");
    expect(button("Hide").disabled).toBe(true);
    expect(document.body.textContent).toContain("Worth is worked out from it");
  });
  it("is not offered where a list is only being started", async () => {
    await act(async () => { render(<FieldRows rows={[newRow("Name"), newRow("Price", "number")]} onChange={vi.fn()} label="Fields" />, root); });
    expect(words("Kind of Price")).not.toContain("Worked out");
  });
});

describe("a list of one's own on Start", () => {
  it("asks what it is a list of and makes the app of what was named", async () => {
    const onUseOwn = vi.fn(async () => {});
    await act(async () => { render(h(StartScreen, { model: { access: "ready", model: "Qwen" }, onSend: vi.fn(), onContinue: vi.fn(), onUseOwn }), root); });
    await press("Or start with your own list");
    await press("Make the app");
    expect(root.textContent).toContain("Say what it is a list of.");
    expect(onUseOwn).not.toHaveBeenCalled();
    await type(root.querySelector(".bd-own input") as HTMLInputElement, "Plants");
    // A name used twice: the line that has it takes the keyboard.
    await type(field("Name of field 2"), "Name");
    await press("Make the app");
    expect(onUseOwn).not.toHaveBeenCalled(); expect(document.activeElement).toBe(field("Name of field 2"));
    await type(field("Name of field 2"), "Room");
    await press("Make the app");
    expect(onUseOwn).toHaveBeenCalledWith({ name: "Plants", one: "plant", many: "plants", fields: [{ label: "Name", type: "text" }, { label: "Room", type: "text" }] });
  });
  it("is not offered by a Builder that cannot make one", async () => {
    await act(async () => { render(h(StartScreen, { model: { access: "ready", model: "Qwen" }, onSend: vi.fn(), onContinue: vi.fn() }), root); });
    expect(button("Or start with your own list")).toBeUndefined();
  });
});
