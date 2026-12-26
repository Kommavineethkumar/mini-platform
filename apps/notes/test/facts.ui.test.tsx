// @vitest-environment happy-dom
// A report the Agent wrote, open in Notes: each figure leads to where it came from, and Update facts brings them up to date.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const REPORT = "# My month\n\nI spent €612[^spent]. My own words.\n\n[^spent]: [Spending](mini://open?app=dev.mini.spending), as shown there. Read 24 Dec 2026, 18:05.";
const LATER = REPORT.replace("€612", "€712").replace("18:05", "19:05");
const note = (id: string, text: string) => ({ id, text, title: text.split("\n")[0], pinned: false, createdAt: 1, updatedAt: 1 });
const m = vi.hoisted(() => ({ kept: new Map<string, unknown>(), openView: vi.fn(), openItem: vi.fn(() => true), toast: vi.fn(), toastError: vi.fn(), invoke: vi.fn(), command: new Set<(c: { name: string; args?: unknown }) => void>(), update: vi.fn(), list: vi.fn() }));
vi.mock("../src/api", () => ({ api: { list: m.list, update: m.update, remove: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []) }, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
  on: (name: string, cb: (c: { name: string }) => void) => { if (name === "command") m.command.add(cb); return () => m.command.delete(cb); },
  handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: m.toast, toastError: m.toastError, openView: m.openView }, invoke: m.invoke, shared: { show() {}, linkable() {}, onOpen: () => () => {}, onInfo: () => () => {}, openItem: m.openItem },
  kv: { get: async (k: string) => m.kept.get(k), set: async (k: string, v: unknown) => { m.kept.set(k, v); } }, request: async () => [],
} }));
import { App } from "../src/App";
import { updatedWords } from "../src/facts/FactsButton";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
const host = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("not there"); await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name);
const mount = async (text = REPORT) => { m.list.mockResolvedValue([note("n_1", text), note("n_2", "Other")]); await act(async () => { render(<App />, host); }); await settle(); };
const preview = async () => { await press([...host.querySelectorAll('[role="radio"], [role="tab"], button')].find((b) => /^Preview/.test(b.textContent || b.getAttribute("aria-label") || ""))); };
const answer = (o: unknown) => ({ status: "ok", output: o });
const asked = () => m.invoke.mock.calls.filter(([a]) => a === "agent.report.facts.v1");

beforeEach(() => { vi.clearAllMocks(); m.kept.clear(); m.update.mockImplementation(async (id: string, patch: { text: string }) => note(id, patch.text)); m.invoke.mockImplementation(async (_: string, i: { text?: string }) => answer(i.text === undefined ? { known: true, count: 1 } : { known: true, text: i.text.replace("€612", "€712").replace("18:05", "19:05"), changed: [{ name: "spent", from: "€612", to: "€712" }], kept: [], notRead: [] })); });
afterEach(() => { render(null, host); });

it("puts the new figures in the note, keeps the words, and takes them back with Undo", async () => {
  await mount();
  await press(button("Update facts"));
  expect(asked().at(-1)?.[1]).toEqual({ id: "n_1", text: REPORT });
  expect(m.toast).toHaveBeenCalledWith("1 fact updated.", "Undo");
  expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value ?? m.update.mock.calls.at(-1)?.[1].text).toBe(LATER);
  await act(async () => { for (const cb of m.command) cb({ name: "toast.action", args: { action: "Undo" } }); }); await settle();
  expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toBe(REPORT);
  expect(m.toast).toHaveBeenLastCalledWith("The facts are back as they were");
});
it("asks nothing for an ordinary note, and offers nothing when the Agent does not know it or is not there", async () => {
  await mount("# Plain\n\nwith a note[^1]\n\n[^1]: by hand");
  expect(asked()).toEqual([]);
  render(null, host);
  m.invoke.mockResolvedValue(answer({ known: false }));
  await mount();
  expect(button("Update facts")).toBeUndefined();
  render(null, host);
  m.invoke.mockRejectedValue(new Error("not found"));
  await mount();
  expect(button("Update facts")).toBeUndefined();
});
it("draws each mark as a number that leads to its source and back, and opens the app from there", async () => {
  await mount();
  await preview();
  const md = host.querySelector(".preview .md");
  const mark = md?.querySelector<HTMLButtonElement>("sup button");
  expect([md?.querySelector("p")?.textContent, mark?.getAttribute("aria-label")]).toEqual(["I spent €6121. My own words.", "Where this comes from: Spending, as shown there. Read 24 Dec 2026, 18:05."]);
  await press(mark);
  const source = md?.querySelector(".md-foot li");
  expect(document.activeElement).toBe(source);
  await press([...(source?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Back"));
  expect(document.activeElement).toBe(mark);
  await press([...(source?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Spending"));
  expect(m.openView).toHaveBeenCalledWith({ app: "dev.mini.spending", view: "main" });
});
it("opens the very thing a figure is from, and only in the workspace the link is for", async () => {
  const at = (link: string) => mount(`# T\n\nRent is €900[^r].\n\n[^r]: [Rent](mini://open?app=dev.mini.bills&item=${link}) in Bills, as shown there.`);
  const source = () => [...host.querySelectorAll<HTMLButtonElement>(".preview .md-foot li button")].find((b) => b.textContent === "Rent");
  await at("mine%3Ar");
  await preview();
  expect([source()?.title, host.querySelector(".preview .md-foot li")?.textContent]).toEqual(["Open Rent in Bills", "1Rent in Bills, as shown there. Back"]);
  await press(source());
  expect(m.openItem).toHaveBeenCalledWith({ app: "dev.mini.bills", key: "mine:r" });
  expect(m.openView).not.toHaveBeenCalled();
  render(null, host);
  m.openItem.mockClear();
  await at("s%3A9&ws=ws_other");
  if (!source()) await preview();
  await press(source());
  expect(m.openItem).not.toHaveBeenCalled();
  expect(m.toastError).toHaveBeenCalledWith("That item is in another workspace. Switch to it, then open the link again.");
});
it("says what was left and what could not be read", () => {
  expect(updatedWords({ changed: [], kept: [], notRead: [] })).toBe("Everything is up to date.");
  expect(updatedWords({ changed: [{ name: "a", from: "1", to: "2" }, { name: "b", from: "1", to: "2" }], kept: ["c"], notRead: [] })).toBe("2 facts updated. One you changed was left as you wrote it.");
  expect(updatedWords({ changed: [], kept: ["c", "d"], notRead: [{ name: "e", why: "Bills is turned off" }] })).toBe("2 you changed were left as you wrote them. 1 fact could not be read: Bills is turned off.");
});
