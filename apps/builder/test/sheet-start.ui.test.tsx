// @vitest-environment happy-dom
// Start › a spreadsheet becomes an app: the ways in, the card where it is confirmed, and what is said when a file is no spreadsheet.
import { render as draw } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StartScreen, type StartScreenProps } from "../src/ui/StartScreen";
import type { SheetPlan, SheetRows } from "../src/core/fromSheet";

let root: HTMLElement;
const cleanup = () => { if (root) { draw(null, root); root.remove(); } };
afterEach(cleanup);
const render = (ui: preact.ComponentChild) => { root = document.createElement("div"); document.body.append(root); act(() => draw(ui, root)); return { container: root }; };
const waitFor = async (fn: () => void) => { for (let i = 0; ; i++) { try { return fn(); } catch (e) { if (i > 200) throw e; } await act(() => new Promise<void>((r) => setTimeout(r, 20))); } };
const byText = (t: string) => [...document.querySelectorAll<HTMLElement>("button, h3, b, p, label, .mini-banner *")].find((e) => e.textContent?.trim() === t) ?? null;
const labelled = (t: string) => document.querySelector<HTMLElement>(`[aria-label="${t}"]`) ?? (() => { const l = [...document.querySelectorAll("label")].find((e) => e.textContent?.trim() === t); return l?.htmlFor ? document.getElementById(l.htmlFor) : l?.querySelector("input") ?? null; })();
const need = <T,>(v: T | null, what: string): T => { if (v === null) throw new Error(`not there: ${what}`); return v; };
const screen = {
  queryByText: byText, getByText: (t: string) => need(byText(t), t), getByLabelText: <T extends HTMLElement>(t: string) => need(labelled(t), t) as T,
  findByText: async (t: string) => { let at: HTMLElement | null = null; await waitFor(() => { at = need(byText(t), t); }); return at as unknown as HTMLElement; },
};
const send = (e: HTMLElement, type: string, more: object = {}) => { act(() => { e.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), more)); }); };
const fireEvent = {
  click: (e: HTMLElement) => act(() => e.click()), keyDown: (e: HTMLElement, m: object) => send(e, "keydown", m),
  change: (e: HTMLElement, m?: { target: { value: string } }) => { if (m) (e as HTMLSelectElement).value = m.target.value; send(e, "change"); },
};
const CSV = ["Name,Team,Joined", ...Array.from({ length: 12 }, (_, i) => `Person ${i},${i % 2 ? "Red" : "Blue"},03/0${(i % 9) + 1}/2026`)].join("\n");
const file = (text: string, name = "members.csv") => new File([text], name, { type: "text/csv" });
function start(more: Partial<StartScreenProps> = {}) {
  const onUseSheet = vi.fn(async (_plan: SheetPlan, _rows: SheetRows) => {});
  const onSend = vi.fn();
  const view = render(<StartScreen model={{ access: "ready" } as StartScreenProps["model"]} onSend={onSend} onContinue={() => {}} onUseReady={async () => {}} onUseSheet={onUseSheet} {...more} />);
  const give = (f: File) => {
    const input = view.container.querySelector<HTMLInputElement>(".bd-sheet-in input[type=file]") as HTMLInputElement;
    Object.defineProperty(input, "files", { configurable: true, value: [f] });
    fireEvent.change(input);
  };
  return { ...view, onUseSheet, onSend, give };
}

// Each reads a real file and loads the card with it, which takes a while on a busy machine.
describe("a spreadsheet on Start", { timeout: 30_000 }, () => {
  it("is confirmed on one card, and makes the app with its rows", async () => {
    const s = start();
    s.give(file(CSV));
    await screen.findByText("Make an app from members.csv");
    expect(screen.getByLabelText<HTMLInputElement>("App name").value).toBe("Members");
    expect(screen.getByLabelText<HTMLInputElement>("One row is one").value).toBe("member");
    expect(document.activeElement?.textContent).toBe("Make the app");
    // 03/01 could be read both ways, so it is asked, once.
    fireEvent.click(screen.getByText("The month"));
    fireEvent.change(screen.getByLabelText("What Team is"), { target: { value: "" } });
    fireEvent.click(screen.getByText("Make the app"));
    await waitFor(() => expect(s.onUseSheet).toHaveBeenCalled());
    const [plan, rows] = s.onUseSheet.mock.calls[0] as [SheetPlan, SheetRows];
    expect(plan.columns.map((c) => c.kind)).toEqual(["text", null, "date"]);
    expect(rows.records[1]).toEqual({ name: "Person 1", joined: "2026-03-02" });
    expect(s.onSend).not.toHaveBeenCalled();
  });
  it.each([["MacIntel", "Drop a file here"], ["Win32", "Drop a file here"], ["Linux x86_64", "Choose a file"]])("offers a drop only where a dropped file arrives: %s", (platform, words) => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("");
    const s = start({ model: { access: "none" } as StartScreenProps["model"] });
    vi.restoreAllMocks();
    expect(s.container.querySelector(".bd-sheet-in[data-prominent]")?.textContent).toContain(words);
  });
  it("says how to choose a file that the window hears of and is not given, as on Linux", async () => {
    const s = start(), letGo = (held: Record<string, string>) => send(s.container, "drop", { dataTransfer: { types: Object.keys(held), files: [], getData: (type: string) => held[type] ?? "" } });
    letGo({ "text/uri-list": "https://mini.test" });
    letGo({ "text/plain": "words" });
    expect(document.querySelector(".mini-banner")).toBeNull();
    letGo({ "text/uri-list": "", "text/html": "" });
    await screen.findByText("Linux doesn't hand Builder a dropped file. Press the button to choose a spreadsheet.");
  });
  it("says what is wrong with a file, and with an app that could not be made", async () => {
    const s = start({ onUseSheet: async () => { throw new Error("Storage is full."); } });
    s.give(file("%PDF-1.7 \u0000\u0001", "a.pdf"));
    await waitFor(() => expect(need(document.querySelector(".mini-banner [aria-live=assertive]"), "what is wrong").textContent).toMatch(/spreadsheet|xlsx/i));
    s.give(file(CSV));
    fireEvent.click(await screen.findByText("Make the app"));
    await screen.findByText("This app could not be made. Storage is full.");
    expect(screen.queryByText("Make the app")).not.toBeNull();
  });
  it("takes pasted rows; closed, they are in the box as they would have been, and other words are left alone", async () => {
    const s = start();
    const box = s.container.querySelector("textarea") as HTMLTextAreaElement;
    const paste = (text: string) => { const e = new Event("paste", { bubbles: true, cancelable: true }); Object.assign(e, { clipboardData: { getData: () => text } }); act(() => { box.dispatchEvent(e); }); return e.defaultPrevented; };
    expect(paste("A rota app\nfor my team")).toBe(false);
    const rows = "Name\tTeam\nAna\tRed\nBo\tBlue";
    expect(paste(rows)).toBe(true);
    await screen.findByText("Make an app from these rows");
    expect(screen.getByLabelText("The first row holds the names")).not.toBeNull();
    fireEvent.keyDown(screen.getByText("Make the app"), { key: "Escape" });
    await waitFor(() => expect(box.value).toBe(rows));
    expect(screen.queryByText("Make an app from these rows")).toBeNull();
  });
  it("takes rows pasted beside the box too, from a .csv as well, and leaves other pastes and other fields alone", async () => {
    const s = start({ model: { access: "none" } as StartScreenProps["model"] });
    const paste = (at: Element, text: string) => { const e = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => text } }); act(() => { at.dispatchEvent(e); }); return e.defaultPrevented; };
    expect(paste(document.body, "just some words")).toBe(false);
    expect(paste(s.container.querySelector("textarea") as Element, CSV)).toBe(false); // commas in the box may be a sentence
    expect(paste(document.body, CSV)).toBe(true);
    await screen.findByText("Make an app from these rows");
    // The card is open: what is pasted now is for its own fields.
    expect(paste(document.body, CSV)).toBe(false);
  });
  it("asks for the name first when pasted rows have none, and Enter there makes the app", async () => {
    const s = start();
    const e = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => "Name\tTeam\nAna\tRed\nBo\tBlue" } });
    act(() => { document.body.dispatchEvent(e); });
    await screen.findByText("Make an app from these rows");
    const name = screen.getByLabelText<HTMLInputElement>("App name");
    expect(document.activeElement).toBe(name);
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, name.value.length]);
    act(() => { name.value = "Teams"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => expect(s.onUseSheet).toHaveBeenCalledTimes(1));
    expect(s.onUseSheet.mock.calls[0]?.[0].name).toBe("Teams");
  });
  it("gives a model the words and the columns, never the rows; with no model only the plain way is there", async () => {
    const s = start({ initial: "Make this into a rota app" });
    s.give(file(CSV));
    fireEvent.click(await screen.findByText("Make it from my words"));
    const ask = s.onSend.mock.calls[0]?.[0] as string;
    expect(ask).toContain("Make this into a rota app");
    expect(ask).toContain("- Joined (date)");
    expect(ask).not.toMatch(/Person|Blue/);
    cleanup();
    const none = start({ initial: "A rota", model: { access: "none" } as StartScreenProps["model"] });
    expect(screen.getByText("Start from a spreadsheet")).not.toBeNull();
    none.give(file(CSV));
    await screen.findByText("Make the app");
    expect(screen.queryByText("Make it from my words")).toBeNull();
  });
});
