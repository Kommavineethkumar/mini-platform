// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ActionKeys } from "./ActionKeys";
import { ActionMenu } from "./ActionMenu";
import { ActionPicker } from "./ActionPicker";
import type { Action, ActionGroup, LabOffer } from "./model";

const GROUPS: ActionGroup[] = [{ id: "open", name: "Find and open" }, { id: "file", name: "This file", menu: "This file…", icon: "file" }];
const ran: string[] = [];
const focused: (string | undefined)[] = [];
const go = (id: string) => () => { ran.push(id); focused.push((document.activeElement as HTMLElement | null)?.id); };
const LIST: Action[] = [
  { id: "find", group: "open", name: "Find in files", menu: "first", keys: "Mod+Shift+F", words: "grep", run: go("find") },
  { id: "rename", group: "file", name: "Rename file", menu: true, keys: "F2", run: go("rename") },
  { id: "pin", group: "file", name: "Pin this file", menu: true, on: true, run: go("pin") },
  { id: "format", group: "file", name: "Format document", menu: true, words: "prettier", why: "Only JSON can be formatted", run: go("format") },
];
const LABS: LabOffer[] = [{ key: "labsConflicts", name: "Settle a conflict", about: "A merge that stopped" }];
let root: HTMLDivElement, text: HTMLTextAreaElement;
const kept = { value: {} as unknown, read: vi.fn(async () => kept.value), keep: vi.fn((v: unknown) => { kept.value = v; }) };
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const closed = vi.fn(), home = vi.fn(), lab = vi.fn();
const open = async () => {
  text.focus();
  await act(async () => { render(<ActionPicker actions={LIST} groups={GROUPS} uses={kept} labs={LABS} onLab={lab} onClose={() => { closed(); render(null, root); }} home={home} />, root); });
  await settle();
};
const field = () => root.querySelector("input") as HTMLInputElement;
const rows = () => [...root.querySelectorAll('[role="option"]')];
const names = () => rows().map((r) => r.querySelector(".act-name")?.textContent);
const type = async (q: string) => { await act(async () => { field().value = q; field().dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (k: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }); await act(async () => { field().dispatchEvent(e); }); await settle(); return e; };

beforeEach(() => {
  ran.length = 0; focused.length = 0; kept.value = {}; for (const f of [closed, home, lab, kept.read, kept.keep]) f.mockClear();
  text = document.createElement("textarea"); text.id = "text"; root = document.createElement("div"); document.body.append(text, root);
});
afterEach(() => { act(() => render(null, root)); document.body.innerHTML = ""; });

it("lists everything by group, says what is on and why something can't be done, and has the keyboard", async () => {
  await open();
  expect(document.activeElement).toBe(field());
  expect([...root.querySelectorAll('[role="group"]')].map((g) => g.getAttribute("aria-label"))).toEqual(["Find and open", "This file"]);
  expect(names()).toEqual(["Find in files", "Rename file", "Pin this file, on", "Format document"]);
  expect(rows()[3]?.getAttribute("aria-disabled")).toBe("true");
  expect(rows()[3]?.textContent).toContain("Only JSON can be formatted");
  expect(root.querySelector('[role="status"]')?.textContent).toBe("");
});

it("Enter does it, with the keyboard back where it was, and remembers that it was used", async () => {
  await open(); await type("grep"); await key("Enter");
  expect(ran).toEqual(["find"]); expect(focused).toEqual(["text"]); // back before it runs: many actions are about where the caret is
  expect(closed).toHaveBeenCalledOnce();
  await open();
  expect(root.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe("Used most");
  expect(names()[0]).toBe("Find in files");
});

it("Enter on what can't be done now says why and stays open", async () => {
  await open(); await type("prettier"); await key("Enter");
  expect(ran).toEqual([]); expect(closed).not.toHaveBeenCalled();
  expect(root.querySelector('[role="status"]')?.textContent).toBe("Format document: Only JSON can be formatted");
});

it("arrows go round, Escape and F1 close it and give the keyboard back", async () => {
  await open();
  await key("ArrowUp"); expect(root.querySelector('[aria-selected="true"]')?.textContent).toContain("Format document");
  await key("ArrowDown"); expect(root.querySelector('[aria-selected="true"]')?.textContent).toContain("Find in files");
  await key("Escape"); expect(closed).toHaveBeenCalledOnce(); expect(document.activeElement).toBe(text); expect(ran).toEqual([]);
  await open(); expect((await key("F1")).defaultPrevented).toBe(true); expect(closed).toHaveBeenCalledTimes(2);
  // What had the keyboard is gone: the app says where it goes.
  await open(); text.remove(); await key("Escape"); expect(home).toHaveBeenCalledOnce();
});

it("the app behind does not hear the list's keys, and what is half written in another script is not an answer", async () => {
  const heard = vi.fn(); window.addEventListener("keydown", heard);
  await open(); await key("p", { ctrlKey: true, shiftKey: true }); expect(heard).not.toHaveBeenCalled();
  await act(async () => { field().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
  await key("Enter"); expect(ran).toEqual([]);
  window.removeEventListener("keydown", heard);
});

it("offers the lab whose words match at the end, and says so when nothing does", async () => {
  await open(); await type("conflict");
  expect(names()).toEqual(["Try in Labs: Settle a conflict…"]);
  await key("Enter"); expect(lab).toHaveBeenCalledWith(LABS[0]);
  await open(); await type("qqqq"); expect(root.textContent).toContain("Nothing here is called “qqqq”");
});

it("opens whole when its storage never answers", async () => {
  kept.read.mockImplementationOnce(() => new Promise(() => {}));
  await open(); await act(async () => { await new Promise((r) => setTimeout(r, 180)); });
  expect(rows()).toHaveLength(4);
});

const menuRows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
it("More opens a group in the same place, and comes back to its row", async () => {
  const close = vi.fn();
  await act(async () => { render(<ActionMenu actions={LIST} groups={GROUPS} breaks={["file"]} x={0} y={0} onClose={close} />, root); });
  const words = () => menuRows().map((r) => r.querySelector(".t")?.textContent);
  expect(words()).toEqual(["Find in files", "This file…"]); expect(document.querySelectorAll('[role="separator"]')).toHaveLength(1);
  await act(async () => { menuRows()[1]?.click(); });
  expect(words()).toEqual(["Back to More, from This file", "Rename file", "Pin this file"]); expect(document.activeElement).toBe(menuRows()[1]);
  await act(async () => { menuRows()[1]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })); });
  expect(words()).toEqual(["Find in files", "This file…"]); expect(document.activeElement).toBe(menuRows()[1]);
  await act(async () => { menuRows()[1]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
  await act(async () => { menuRows()[2]?.click(); });
  expect(ran).toEqual(["pin"]); expect(close).toHaveBeenCalledOnce();
});

it("the list of keys is the same list", async () => {
  await act(async () => { render(<ActionKeys actions={LIST} groups={GROUPS} onClose={() => {}} />, root); });
  expect([...document.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["Find in files", "Rename file"]);
});
