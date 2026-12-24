// @vitest-environment happy-dom
// A recipe that reads what Articles gives only once the person said so there: its sheet and its routine say what to turn on, open
// that setting without pressing it, and say nothing once it is on.
import { mini } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { READING } from "../src/ready/reading";
import { api } from "../src/ui/api";
import { AskToRead } from "../src/ui/AskToRead";
import { Detail } from "../src/ui/Detail";

const recipe = READING[0] as (typeof READING)[number];
let root: HTMLElement, oldUi: PropertyDescriptor | undefined, answer: () => Promise<unknown>;
const openView = vi.fn();
beforeEach(() => {
  openView.mockReset();
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(api, "actions").mockResolvedValue([]);
  vi.spyOn(mini, "call").mockImplementation((async (a: string) => (a === "articles.recipes.allowed.v1" ? answer() : {})) as never);
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, toastError() {}, openView } });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); if (oldUi) Object.defineProperty(mini, "ui", oldUi); vi.restoreAllMocks(); });
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const sheet = async (installed = ["dev.mini.articles", "dev.mini.notes"]) => { await act(() => render(<Detail recipe={recipe} installed={new Set(installed)} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root)); await settle(); };

it("says before a run what to turn on and where, as the one next step, and goes once it is on", async () => {
  answer = async () => ({ on: false });
  await sheet();
  expect(document.body.textContent).toContain("Turn on “Let recipes and routines read my saved pages and highlights” in Articles’ settings.");
  expect([...document.querySelectorAll(".btn.primary")].map((b) => b.textContent?.trim())).toEqual(["Open Articles’ settings"]);
  await act(() => button("Open Articles’ settings")?.click());
  expect(openView).toHaveBeenCalledWith({ app: "core", view: "library", params: { appId: "dev.mini.articles", section: "settings", row: "recipesReadSaved" } });
  answer = async () => ({ on: true });
  await act(() => { window.dispatchEvent(new Event("focus")); }); await settle();
  expect(document.body.textContent).not.toContain("Needs your OK");
  expect(button("Run")?.classList.contains("primary")).toBe(true);
});
it("says nothing of a switch while Articles is not here, or can't say", async () => {
  answer = async () => ({ on: false });
  await sheet(["dev.mini.notes"]);
  expect(document.body.textContent).not.toContain("Needs your OK");
  answer = () => Promise.reject(new Error("not here"));
  await act(() => render(null, root)); await sheet();
  expect(document.body.textContent).not.toContain("Needs your OK");
});
it("says the same where a routine is set up, and what happens until then", async () => {
  answer = async () => ({ on: false });
  await act(() => render(<AskToRead recipe={recipe} />, root)); await settle();
  expect(root.textContent).toContain("Until then each run stops there and writes nothing.");
  await act(() => render(<AskToRead recipe={{ steps: [] }} />, root)); await settle();
  expect(root.textContent).toBe("");
});
