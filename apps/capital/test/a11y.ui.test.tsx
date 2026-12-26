// @vitest-environment happy-dom
// What a screen reader is told in Capital: what a change did, which row a button acts on, and the week's figures in words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const now = new Date(), pad = (n: number) => String(n).padStart(2, "0");
const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
// Never the hour in progress: that one has a card of its own over the list, with a button of the same name.
const at = now.getHours() === 9 ? "11:00" : "09:00";
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:one" }, settings: {}, on: () => () => {}, activeInterval: () => () => {}, ui: { setTitle: () => {} }, intents: { send: async () => ({ ok: true }) },
  call: async (name: string) => name.includes("hour.list") ? { hours: [{ id: "h1", date: day, startTime: at, intention: "Write spec", category: "Learning", status: "planned" }] }
    : name.includes("backlog.list") ? { backlog: [{ id: "b1", title: "Tidy docs", minutes: 30, energy: "Low", category: "Learning", status: "open" }] }
    : name.includes("task.list") ? { tasks: [{ id: "t1", title: "Sort inbox", status: "queued" }] } : {},
} }));
import { App } from "../src/App";
import { PatternsView } from "../src/PatternsView";
import type { Weekly } from "../src/core";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const host = document.body.appendChild(document.createElement("div"));
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const start = async () => { await act(async () => render(<App />, host)); await settle(); };
const button = (text: string) => must([...host.querySelectorAll("button")].find((b) => b.textContent === text));
const go = async (tab: string) => { await act(async () => button(tab).click()); await settle(); };
const said = () => host.querySelector('main > .sr-only[role="status"]')?.textContent;
const type = (el: HTMLInputElement, v: string) => act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const submit = async (form: HTMLFormElement) => { await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
afterEach(() => { render(null, host); });

it("says each change once it is saved", async () => {
  await start();
  expect(said()).toBe("");
  await submit(must(host.querySelector("form")));
  expect(said()).toBe("Hour planned.");
  await go("Backlog");
  await submit(must(host.querySelector("form")));
  expect(said()).toBe("Added to the backlog.");
  await go("Agent queue");
  await submit(must(host.querySelector("form")));
  expect(said()).toBe("Task queued.");
});

it("names the row in each row's buttons, and the hour in the close-out form", async () => {
  await start();
  expect([...document.querySelectorAll("article button")].find(b => b.textContent === "Start")?.getAttribute("aria-label")).toBe("Start Write spec");
  expect(button("Close out").getAttribute("aria-label")).toBe("Close out Write spec");
  await act(async () => button("Close out").click());
  expect(must(document.getElementById("close-activity")).closest("form")?.getAttribute("aria-label")).toBe("Close out Write spec");
  await go("Backlog");
  expect(button("Plan this hour").getAttribute("aria-label")).toBe("Plan this hour: Tidy docs");
  await go("Agent queue");
  expect(button("Hand to Agent").getAttribute("aria-label")).toBe("Hand to Agent: Sort inbox");
});

it("counts search results with a noun and leaves the shortcut key out of the field's name", async () => {
  await start();
  await go("Backlog");
  const box = must(host.querySelector<HTMLInputElement>('input[type="search"]'));
  await type(box, "zzz");
  expect(host.querySelector(".backlog-count")?.textContent).toBe("0 of 1 items shown");
  expect(must(box.closest("label")).querySelector("kbd")?.getAttribute("aria-hidden")).toBe("true");
});

it("says the week's figures in words", async () => {
  const weekly: Weekly = { count: 3, averageValue: null, outputCount: 0, interruptions: 0, recommendation: "", categoryCounts: {},
    modes: { human: 0, agent: 0, oversight: 0 }, timeBands: { morning: 0, afternoon: 0, evening: 0 }, days: [{ date: "2026-12-21", hours: 3, leverage: 1 }] } as unknown as Weekly;
  vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } });
  try {
    await act(async () => render(<PatternsView weekly={weekly} />, host));
    const bar = must(host.querySelector(".leverage progress"));
    expect([bar.getAttribute("aria-label"), bar.getAttribute("aria-valuetext")]).toEqual(["Mon, hours worth 4 or 5", "1 of 3 closed hours"]);
    expect([...host.querySelectorAll(".mini-stat")].find((k) => k.textContent?.startsWith("Average value"))?.textContent).toContain("No value yet");
    expect(host.querySelector(".pt-copy")?.hasAttribute("aria-live")).toBe(false);
    await act(async () => button("Copy week summary").click());
    await settle();
    expect(host.querySelector(".cw-top [role='status']")?.textContent).toBe("Week summary copied.");
  } finally { vi.unstubAllGlobals(); }
});
