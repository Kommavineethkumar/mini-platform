// The card under the page and the Answers page: what each state shows, and what their buttons do.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ready as init, mini } from "../mini";
import { boot } from "../state";
import { KV } from "../core/types";
import type { Job } from "../core/jobs";
import { jobNow, jobs, loadJobs, openJobChat, resetJobsForTests } from "../jobs";
import { AnswersPage, JobStrip } from "./Jobs";

vi.mock("../jobs", async (real) => ({ ...await real<typeof import("../jobs")>(), openJobChat: vi.fn() }));

const need = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`Expected ${what} to exist.`); return v; };
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const job = (id: string, over: Partial<Job> = {}): Job => ({ id, ask: `find ${id}`, state: "working", startedAt: Date.now() - 1000, ...over });
const done = (id: string, over: Partial<Job> = {}): Job => job(id, { state: "done", endedAt: Date.now(), answer: `Answer ${id}`, chatId: `chat_${id}`, ...over });
const seed = async (...list: Job[]) => { await mini.kv.set(KV.jobs, list); await act(async () => { await loadJobs(); }); };
const stored = async () => (await mini.kv.get<Job[]>(KV.jobs)) ?? [];
let root: HTMLElement;
const onOpen = vi.fn(), onShowTab = vi.fn(), onAll = vi.fn();
const strip = () => act(async () => { render(h(JobStrip, { onOpen, onShowTab, onAll }), root); await wait(20); });
const page = () => act(async () => { render(h(AnswersPage, { onOpen, onShowTab }), root); await wait(20); });
const labels = () => [...root.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
/** A row of the menu that is open. */
const choose = (label: string) => act(async () => { need([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.trim() === label), label).click(); await wait(); });
const press = async (label: string) => {
  const b = need([...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent?.trim()) === label), label);
  await act(async () => { b.focus(); b.click(); await wait(); });
};

beforeEach(async () => {
  await init(); await boot({ wipePrivate: false });
  await mini.kv.delete(KV.jobs);
  resetJobsForTests();
  await act(async () => { await loadJobs(); });
  vi.clearAllMocks();
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

describe("the card under the page", () => {
  it("is not there without a job, nor once the last one was put away", async () => {
    await strip();
    expect(root.innerHTML).toBe("");
    await seed(done("a", { seen: true }));
    expect(root.querySelector(".job-strip")).toBeNull();
  });

  it("says what is asked and what Mini is doing, with one way to stop it", async () => {
    await seed(job("hours"));
    await strip();
    expect(root.textContent).toContain("find hours");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Working on it…");
    expect(labels()).toEqual(["Stop"]);
    await press("Stop");
    expect((await stored())[0]).toMatchObject({ stopping: true });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Stopping…");
  });

  it("leads to the question when the job waits for the person", async () => {
    await seed(job("hours", { runId: "r1", chatId: "c1" }));
    await act(async () => { jobNow.value = { hours: { waiting: true } }; });
    await strip();
    expect(root.querySelector(".job-strip")?.getAttribute("data-state")).toBe("waiting");
    await press("Answer it");
    expect(openJobChat).toHaveBeenCalledWith(expect.objectContaining({ id: "hours", chatId: "c1" }));
  });

  it("shows the answer as plain words, with the pages it came from", async () => {
    await seed(done("hours", { answer: "Open <b>9 to 5</b>", pages: [{ url: "https://www.clinic.example/hours", title: "Hours" }], cited: true }));
    await strip();
    expect(root.querySelector(".job-answer")?.textContent).toBe("Open <b>9 to 5</b>");
    expect(root.querySelector(".job-answer b")).toBeNull();
    expect(root.querySelector(".job-pages")?.textContent).toContain("From");
    await act(async () => { need(root.querySelector<HTMLButtonElement>(".job-page")).click(); });
    expect(onOpen).toHaveBeenCalledWith("https://www.clinic.example/hours");
  });

  it("puts an answer away without losing it", async () => {
    await seed(done("hours"));
    await strip();
    await press("Put this away. It stays in Answers");
    expect(root.querySelector(".job-strip")).toBeNull();
    expect((await stored())[0]).toMatchObject({ id: "hours", state: "done", seen: true });
  });

  it("hands the keyboard on when the last card is put away", async () => {
    await seed(done("hours"));
    const onAway = vi.fn();
    await act(async () => { render(h(JobStrip, { onOpen, onShowTab, onAll, onAway }), root); await wait(20); });
    await press("Put this away. It stays in Answers");
    expect(onAway).toHaveBeenCalledOnce();
  });

  it("makes a long answer, which scrolls in the card, a stop for the keyboard, and a short one none", async () => {
    const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    await seed(done("hours"));
    await strip();
    expect(root.querySelector(".job-answer")?.getAttribute("tabindex")).toBe("0");
    expect(root.querySelector(".job-answer")?.getAttribute("aria-label")).toBe("Answer");
    tall.mockReturnValue(0);
    await act(async () => { render(null, root); }); await strip();
    expect(root.querySelector(".job-answer")?.hasAttribute("tabindex")).toBe(false);
  });

  it("says why a job failed and offers it again", async () => {
    await seed(job("hours", { state: "failed", endedAt: Date.now(), problem: "The site did not answer." }));
    await strip();
    expect(root.textContent).toContain("The site did not answer.");
    expect(labels()).toContain("Try again");
    expect(labels()).not.toContain("Copy");
  });

  it("names the others and leads to all of them", async () => {
    await seed(done("b"), done("a"));
    await strip();
    await press("1 more");
    expect(onAll).toHaveBeenCalled();
  });
});

describe("the Answers page", () => {
  it("says how to get a first answer", async () => {
    await page();
    expect(root.textContent).toContain("No answers yet");
    expect(root.querySelector("ul")).toBeNull();
  });

  it("lists every job, put away or not, and removes one", async () => {
    await seed(done("b"), done("a", { seen: true }), job("c", { state: "stopped", endedAt: Date.now(), seen: true }));
    await page();
    expect([...root.querySelectorAll(".job-item h2")].map((e) => e.textContent)).toEqual(["find b", "find a", "find c"]);
    expect(root.textContent).toContain("Stopped");
    await press("More for find b");
    await choose("Remove");
    expect((await stored()).map((j) => j.id)).toEqual(["a", "c"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("More for find a");
  });

  it("offers no way to remove one under way", async () => {
    await seed(job("a"));
    await page();
    expect(labels()).toEqual(["Get one thing from a page", "Stop"]);
    expect(jobs.value).toHaveLength(1);
  });
});
