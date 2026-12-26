// "Get one thing from a page": the form, and what its card and row in Answers show and do.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Job } from "../core/jobs";
import { KV } from "../core/types";
import { jobs, loadJobs, lookAtJobs, resetJobsForTests } from "../jobs";
import { ready as init, mini } from "../mini";
import { answerPanel, endLost, NEEDS_MODEL, NO_MODEL } from "../pageAnswer/ask";
import { boot } from "../state";
import { AnswersPage, JobStrip } from "./Jobs";
import { PageAnswerDialog } from "./PageAnswerDialog";

const need = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`Expected ${what} to exist.`); return v; };
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const URL_ = "https://baths.example/prices", found = (text: string, line = `Day pass ${text}`, by = "mini") => ({ says: "found", by, parts: [{ text, line }] });
const row = (id: string, over: Partial<Job> = {}): Job => ({ id, ask: "price of a day pass", state: "done", startedAt: Date.now() - 1000, endedAt: Date.now(), on: { url: URL_, title: "Baths" }, answer: "£8.50", said: found("£8.50") as Job["said"], pages: [{ url: URL_, title: "Baths" }], cited: true, ...over });
const seed = async (...list: Job[]) => { await mini.kv.set(KV.jobs, list); await act(async () => { await loadJobs(); }); };
const stored = async () => (await mini.kv.get<Job[]>(KV.jobs)) ?? [];
let root: HTMLElement, call: { mock: { calls: unknown[][] } };
let answers: Record<string, (input: any) => unknown>;
const draw = (what: any, props: any = {}) => act(async () => { render(h(what, props), root); await wait(20); });
const strip = () => draw(JobStrip, { onOpen: vi.fn(), onShowTab: vi.fn(), onAll: vi.fn() });
const button = (label: string) => need([...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent?.trim()) === label), label);
const labels = () => [...root.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
/** A row of the menu that is open. */
const choose = (label: string) => act(async () => { need([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.trim() === label), label).click(); await wait(); });
const press = (label: string) => act(async () => { button(label).click(); await wait(); });
const type = (name: string, v: string) => act(async () => { const i = need(document.querySelector<HTMLInputElement>(`input[name="${name}"]`)); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
const calls = (id: string) => call.mock.calls.filter((c: unknown[]) => c[0] === id).map((c: unknown[]) => c[1]);

beforeEach(async () => {
  await init(); await boot({ wipePrivate: false });
  await mini.kv.delete(KV.jobs); await mini.kv.delete("browser.pageAnswer.model");
  resetJobsForTests();
  await act(async () => { await loadJobs(); });
  answers = { "browser.page.answer.v1": () => ({ answer: found("£8.50"), page: { title: "Baths" }, visitor: true }) };
  call = vi.spyOn(mini, "call").mockImplementation((async (id: string, input: unknown) => { const f = answers[id]; if (!f) throw Object.assign(new Error(`no ${id}`), { code: "not_found" }); return f(input); }) as never);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { answerPanel.value = null; render(null, root); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

describe("the form", () => {
  it("starts from the page in front, asks one thing, closes, and the answer comes on the card", async () => {
    answerPanel.value = { url: URL_, title: "Baths" };
    await draw(PageAnswerDialog);
    expect(document.activeElement?.getAttribute("name")).toBe("ask");
    await press("Get it");
    expect(document.body.textContent).toContain("Say what you want from the page.");
    expect(call).not.toHaveBeenCalled();
    await type("ask", "price of a day pass");
    await press("Get it");
    expect(answerPanel.value).toBeNull();
    expect(calls("browser.page.answer.v1")).toEqual([{ url: URL_, ask: "price of a day pass", allowModel: false }]);
    expect(await stored()).toMatchObject([{ ask: "price of a day pass", state: "done", answer: "£8.50", visitor: true, on: { url: URL_, title: "Baths" } }]);
    await strip();
    expect(root.querySelector(".job-answer")?.textContent).toBe("£8.50");
    expect(root.querySelector(".job-proof q")?.textContent).toBe("Day pass £8.50");
    expect(root.querySelector(".job-answer")?.getAttribute("data-short")).toBe("");
  });
  it("takes any public page, and says when an address is none", async () => {
    answerPanel.value = {};
    await draw(PageAnswerDialog);
    expect(document.activeElement?.getAttribute("name")).toBe("url");
    await type("ask", "the price"); await type("url", "192.168.0.1/x");
    await press("Get it");
    expect(document.body.textContent).toContain("Type the address of a page on the web.");
    await type("url", "baths.example/prices");
    await press("Get it");
    expect(calls("browser.page.answer.v1")).toMatchObject([{ url: URL_ }]);
  });
  it("shows the time and when to tell only for one that comes again", async () => {
    const watch = { id: "w1", every: 1440, at: "07:30", rule: { kind: "answer", speak: "each" }, title: "Baths", answer: found("£8.50") };
    answers["browser.watch.create.v1"] = () => ({ watch, created: true });
    answerPanel.value = { url: URL_, title: "Baths", ask: "price of a day pass" };
    await draw(PageAnswerDialog);
    expect(document.querySelector('input[type="time"]')).toBeNull();
    expect(document.querySelector('[role="radiogroup"]')).toBeNull();
    await act(async () => { const s = need(document.querySelector("select")); s.value = "day"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { const t = need(document.querySelector<HTMLInputElement>('input[type="time"]')); t.value = "07:30"; t.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { need([...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')][1]).click(); });
    await press("Get it");
    expect(calls("browser.watch.create.v1")).toEqual([{ url: URL_, ask: "price of a day pass", every: "day", at: "07:30", answer: "each", tell: "notice", days: 366, allowModel: false }]);
    expect(await stored()).toMatchObject([{ state: "done", answer: "£8.50", repeat: { watch: "w1", when: "every day at 07:30", speak: "each" } }]);
  });
  it("asked twice, the one that is there comes to the front", async () => {
    await seed(row("p1", { seen: true, repeat: { watch: "w1", when: "every day", speak: "different" } }));
    answers["browser.watch.create.v1"] = () => ({ watch: { id: "w1", every: 1440, rule: { kind: "answer", speak: "different" } }, created: false });
    answerPanel.value = { url: URL_, title: "Baths", ask: "price of a day pass", every: "day" };
    await draw(PageAnswerDialog);
    await press("Get it");
    const now = await stored();
    expect(now.map((j) => j.id)).toEqual(["p1"]);
    expect(now[0]).not.toHaveProperty("seen");
  });
});

describe("the card", () => {
  it("says that the page does not say, and that a visitor may see less", async () => {
    await seed(row("a", { answer: "The page doesn’t seem to say.", said: { says: "none", parts: [], by: "model" }, visitor: true }));
    await strip();
    expect(root.textContent).toContain("The page doesn’t seem to say.");
    expect(root.textContent).toContain("without signing in");
    expect(root.textContent).toContain("Read by your AI service");
    expect(labels()).not.toContain("Copy");
  });
  it("draws the page's words as text, and what it said before", async () => {
    await seed(row("a", { answer: "<b>£9</b>", said: found("<b>£9</b>") as Job["said"], was: "£8.50" }));
    await strip();
    expect(root.querySelector(".job-answer b")).toBeNull();
    expect(root.textContent).toContain("Before £8.50");
  });
  it("asks once before the AI service reads a page, and remembers the yes", async () => {
    answers["browser.page.answer.v1"] = (i) => { if (!i.allowModel) return { needs: "model" }; return { answer: found("green", "The slide is green", "model"), page: { title: "Baths" }, visitor: true }; };
    answerPanel.value = { url: URL_, title: "Baths", ask: "colour of the slide" };
    await draw(PageAnswerDialog);
    await press("Get it");
    await strip();
    expect(root.textContent).toContain(NEEDS_MODEL);
    await press("Use my AI service");
    expect(root.querySelector(".job-answer")?.textContent).toBe("green");
    expect(calls("browser.page.answer.v1").map((c: any) => c.allowModel)).toEqual([false, true]);
    // The yes is there, and still nothing to read with: then the way is Settings, not another yes.
    answers["browser.page.answer.v1"] = () => ({ needs: "model" });
    expect(labels()).not.toContain("Look now"); // it has just looked: the list has it
    await act(async () => { render(null, root); }); await draw(AnswersPage, { onOpen: vi.fn(), onShowTab: vi.fn() });
    await press("More for colour of the slide"); await choose("Look now");
    expect(root.textContent).toContain(NO_MODEL);
    expect(labels()).not.toContain("Use my AI service");
    // What it said last is still there.
    expect(root.querySelector(".job-answer")?.textContent).toBe("green");
  });
  it("is not taken for a job of the agent, and one left behind ends by itself", async () => {
    await seed(row("a", { state: "working", startedAt: Date.now() - 1_000_000, answer: undefined, said: undefined, endedAt: undefined }), row("b", { state: "working", startedAt: Date.now(), said: undefined }));
    await lookAtJobs();
    expect(call).not.toHaveBeenCalled();
    await act(async () => { await endLost(); });
    expect((await stored()).map((j) => j.state)).toEqual(["failed", "working"]);
  });
  it("stopping while the page is read keeps an answer that comes later away", async () => {
    let done = (_: unknown) => {};
    answers["browser.page.answer.v1"] = () => new Promise((r) => { done = r; });
    answerPanel.value = { url: URL_, title: "Baths", ask: "price of a day pass" };
    await draw(PageAnswerDialog);
    await press("Get it");
    await strip();
    expect(root.textContent).toContain("Reading the page…");
    await press("Stop");
    await act(async () => { done({ answer: found("£8.50"), page: { title: "Baths" }, visitor: true }); await wait(); });
    expect((await stored())[0]).toMatchObject({ state: "stopped" });
    expect((await stored())[0]).not.toHaveProperty("answer");
  });
});

describe("the Answers page", () => {
  const page = () => draw(AnswersPage, { onOpen: vi.fn(), onShowTab: vi.fn() });
  it("has one clear way to ask a page, and says when an answer comes again", async () => {
    await seed(row("a", { repeat: { watch: "w1", when: "every day at 08:00", speak: "different" } }));
    await page();
    expect(root.querySelectorAll(".btn.primary, .btn-primary, button[data-kind='primary']").length).toBeLessThanOrEqual(1);
    expect(root.textContent).toContain("Every day at 8:00 AM, when it is different");
    await press("Get one thing from a page");
    expect(answerPanel.value).toEqual({});
  });
  it("stops one that comes again, and removing it stops it too", async () => {
    answers["browser.watch.remove.v1"] = () => ({ removed: true });
    await seed(row("a", { repeat: { watch: "w1", when: "every day", speak: "each" } }), row("b", { ask: "hours", repeat: { watch: "w2", when: "every day", speak: "each" } }));
    await page();
    await press("More for price of a day pass"); await choose("Stop bringing this");
    expect((await stored())[0]).not.toHaveProperty("repeat");
    await press("More for hours"); await choose("Remove");
    expect(calls("browser.watch.remove.v1")).toEqual([{ id: "w1" }, { id: "w2" }]);
    expect((await stored()).map((j) => j.id)).toEqual(["a"]);
  });
  it("copies the answer with its page, address and when it was read", async () => {
    const write = vi.fn(async (_text: string) => {}), had = Object.getOwnPropertyDescriptor(navigator, "clipboard"), ui = mini.ui, own = Object.getOwnPropertyDescriptor(mini, "ui");
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    try {
      const at = new Date(2026, 11, 25, 9, 5).getTime(), toast = vi.fn();
      Object.defineProperty(mini, "ui", { value: { ...ui, toast }, configurable: true });
      await seed(row("a", { readAt: at }));
      await strip();
      await press("Copy");
      expect(write).toHaveBeenCalledWith(`£8.50\n\nBaths: ${URL_}\nRead ${new Date(at).toLocaleString([], { dateStyle: "long", timeStyle: "short" })}`);
      expect(toast).toHaveBeenCalledWith("Answer copied with its page and time");
    } finally { if (had) Object.defineProperty(navigator, "clipboard", had); else Reflect.deleteProperty(navigator, "clipboard"); if (own) Object.defineProperty(mini, "ui", own); else Reflect.deleteProperty(mini, "ui"); }
  });
  it("offers a one-off again on a schedule", async () => {
    await seed(row("a"));
    await page();
    // The row shows the one thing most people would do; the rest is in its menu.
    expect(labels()).toEqual(expect.arrayContaining(["Copy", "More for price of a day pass"]));
    expect(labels()).not.toContain("Look now");
    await press("More for price of a day pass"); await choose("Get it again…");
    expect(answerPanel.value).toEqual({ url: URL_, title: "Baths", ask: "price of a day pass", every: "day" });
  });
});
