// @vitest-environment happy-dom
// The tour for new people, as its maker changes it: opened from About this app, the steps the app suggests, one of them put in other
// words and moved, the tour switched off with its steps kept, and a step whose part is gone (docs/design/builder-tour.md).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { Tour } from "../src/core/app/tour";
import { draftOf } from "../src/core/blueprints";
import type { Draft } from "../src/core/types";
import { AppDetails } from "../src/ui/AppDetails";
import { TourEditor } from "../src/ui/TourEditor";

const header: AppHeader = { name: "Leads", description: "Who to call.", icon: "check", permissions: [] };
const HTML = "<!doctype html><html lang=\"en\"><head><title>Leads</title></head><body><main><h1>Leads</h1><button id=\"add\">New lead</button></main></body></html>";
const PARTS = [{ kind: "heading", words: "Leads" }, { kind: "button", words: "New lead" }];
const SUGGEST = [{ title: "Welcome to Leads", text: "Who to call." }, { title: "New lead", text: "Start here.", at: PARTS[1] }];
const draft = async (tour?: Tour): Promise<Draft> => ({ ...withApp(draftOf("focus"), await commit(undefined, { html: HTML, header, ask: "Leads", status: "done", at: 1 })), name: "Leads", ...(tour ? { tour } : {}) });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const box = () => document.querySelector<HTMLElement>(".bd-tour")!;
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const press = (label: string) => act(async () => { button(label)!.click(); });
const steps = () => [...box().querySelectorAll(".bd-tour-step .ell")].map((s) => s.textContent);
const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });

/** The editor on a draft, with what the app in the frame says of itself. */
async function open(tour?: Tour) {
  const onSave = vi.fn(), onClose = vi.fn();
  await act(async () => { render(h(TourEditor, { draft: await draft(tour), theme: "light", onSave, onClose }), root); });
  const frame = box().querySelector("iframe")!, sent = vi.fn();
  const channel = /"channel":"([\d-]+)"|channel="([\d-]+)"|([\d]+-[\d]+-[\d]+-[\d]+)/.exec(frame.srcdoc)?.slice(1).find(Boolean);
  expect(channel).toBeTruthy();
  const win = { postMessage: sent };
  Object.defineProperty(frame, "contentWindow", { value: win, configurable: true });
  const say = (payload: unknown, source: unknown = win) => act(async () => {
    const e = new MessageEvent("message", { data: { miniPreview: 1, channel, payload: JSON.stringify(payload) } });
    Object.defineProperty(e, "source", { value: source });
    window.dispatchEvent(e);
  });
  return { onSave, onClose, sent, say };
}

it("starts from the steps the app suggests, and leaves them to the app while nobody changes one", async () => {
  const { onSave, say, sent } = await open();
  expect(box().textContent).toContain("Looking at the app…");
  await say({ type: "tour-parts", parts: PARTS, suggest: SUGGEST }, {});
  expect(steps()).toEqual([]);
  await say({ type: "tour-parts", parts: PARTS, suggest: SUGGEST });
  expect(steps()).toEqual(["Welcome to Leads", "New lead"]);
  await wait();
  expect(sent.mock.calls.at(-1)?.[0]).toMatchObject({ type: "tour-show", at: 0, steps: [{ title: "Welcome to Leads" }, { title: "New lead" }] });
  await press("Save");
  expect(onSave).toHaveBeenCalledWith(undefined);
});

it("puts a step in other words, points it at something else, moves it and adds one", async () => {
  const { onSave, say } = await open();
  await say({ type: "tour-parts", parts: PARTS, suggest: SUGGEST });
  await act(async () => { box().querySelectorAll<HTMLElement>(".bd-tour-step")[1]!.click(); });
  await type(box().querySelector(".bd-tour-form input")!, "Somebody new");
  await type(box().querySelector(".bd-tour-form textarea")!, "Add them right after the call.");
  await press("Earlier");
  expect(steps()).toEqual(["Somebody new", "Welcome to Leads"]);
  await press("Add a step");
  expect(document.activeElement).toBe(box().querySelector(".bd-tour-form input"));
  expect(steps()).toEqual(["Somebody new", "Welcome to Leads", "New step"]);
  // One with no words is not a step.
  await press("Save");
  expect(onSave).toHaveBeenCalledWith({ steps: [{ title: "Somebody new", text: "Add them right after the call.", at: PARTS[1] }, { title: "Welcome to Leads", text: "Who to call." }] });
});

it("switches the tour off and keeps the steps", async () => {
  const mine: Tour = { steps: [{ title: "Hello", text: "One thing first." }] };
  const { onSave, say } = await open(mine);
  await say({ type: "tour-parts", parts: PARTS, suggest: SUGGEST });
  expect(steps()).toEqual(["Hello"]);
  await press("Show the tour");
  expect(box().textContent).toContain("Nobody gets a tour of this app.");
  await press("Save");
  expect(onSave).toHaveBeenCalledWith({ off: true, steps: mine.steps });
});

it("goes back to what the app suggests", async () => {
  const { onSave, say } = await open({ steps: [{ title: "Hello", text: "One thing first." }] });
  await say({ type: "tour-parts", parts: PARTS, suggest: SUGGEST });
  await press("Use the suggested steps");
  expect(steps()).toEqual(["Welcome to Leads", "New lead"]);
  await press("Save");
  expect(onSave).toHaveBeenCalledWith(undefined);
});

it("says which step points at a part that the app no longer has", async () => {
  const old: Tour = { steps: [{ title: "Hello", text: "" }, { title: "Export", text: "Here.", at: { kind: "button", words: "Export all" } }] };
  await open(old);
  const rows = [...box().querySelectorAll(".bd-tour-step")];
  expect(rows.map((r) => !!r.querySelector(".bd-tour-gone"))).toEqual([false, true]);
  await act(async () => { (rows[1] as HTMLElement).click(); });
  expect(box().textContent).toContain("The app no longer has this part, so people skip this step.");
});

it("About this app says what new people get, and opens it", async () => {
  const onTour = vi.fn(), onClose = vi.fn(), d = await draft();
  const about = (tour?: Tour) => act(async () => { render(h(AppDetails, { name: "Leads", version: 1, description: "Who to call.", app: d.app!, tour, onTour, onClose, onDownload: () => {} } as never), root); });
  await about();
  expect(document.body.textContent).toContain("A short tour");
  await press("See the tour");
  expect(onTour).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
  await about({ off: true, steps: [] });
  expect(document.body.textContent).toContain("No tour");
  expect(button("Change the tour")).toBeTruthy();
  await about({ steps: [{ title: "Export", text: "Here.", at: { kind: "button", words: "Export all" } }] });
  expect(document.body.textContent).toMatch(/no longer has/);
});
