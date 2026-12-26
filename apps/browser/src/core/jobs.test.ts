import { describe, expect, it } from "vitest";
import { ANSWER_MAX, JOBS_KEPT, addJob, answerText, endJob, frontJob, jobPrompt, looksLikeJob, pagesOf, patchJob, readAnswer, readJobs, removeJob, type Job } from "./jobs";
import { addressSuggestions, enterPick, resolveCommit } from "./omnibox";
import { suggest } from "./suggest";

const job = (id: string, over: Partial<Job> = {}): Job => ({ id, ask: `do ${id}`, state: "working", startedAt: 1_000, ...over });
const visit = (url: string, title = "") => ({ url, title });

describe("the answer a run brings back", () => {
  it("takes the list of pages off the end and reads its addresses", () => {
    const r = readAnswer("The clinic is open **9 to 5**, Monday to Friday.\n\nPages:\nhttps://clinic.example/hours\n- https://maps.example/clinic.");
    expect(r).toEqual({ answer: "The clinic is open 9 to 5, Monday to Friday.", named: ["https://clinic.example/hours", "https://maps.example/clinic"] });
  });
  it("knows the list when the model made its line a heading or called it sources", () => {
    for (const line of ["**Pages:**", "## Sources", "pages"]) expect(readAnswer(`Yes.\n${line}\n[Hours](https://a.example/h)`)).toEqual({ answer: "Yes.", named: ["https://a.example/h"] });
  });
  it("keeps words that follow such a line, which is then no list", () => {
    const raw = "It has three parts.\nPages:\nThe first one is about boats.";
    expect(readAnswer(raw).answer).toBe(raw);
  });
  it("draws no Markdown and leaves no link in the words", () => {
    expect(readAnswer("# Hours\n* [Open](https://evil.example/x) at `9`\n* Shut at 5").answer).toBe("Hours\n• Open at 9\n• Shut at 5");
  });
  it("cuts an answer that is far too long", () => {
    expect(readAnswer("word ".repeat(4_000)).answer.length).toBeLessThanOrEqual(ANSWER_MAX);
  });
});

describe("the pages under an answer", () => {
  const opened = [visit("https://duckduckgo.com/?q=clinic", "clinic at DuckDuckGo"), visit("https://clinic.example/", "Clinic"), visit("https://clinic.example/hours", ""), visit("https://accounts.example/login", "Sign in")];
  it("lists what the answer names, only when the job opened it", () => {
    expect(pagesOf(opened, ["https://www.clinic.example/hours/#top", "https://never-opened.example/"])).toEqual({ pages: [{ url: "https://clinic.example/hours", title: "clinic.example/hours" }], cited: true });
  });
  it("lists what it opened, newest first, when the answer names none; never result lists or sign-in pages", () => {
    expect(pagesOf(opened, [])).toEqual({ pages: [{ url: "https://clinic.example/hours", title: "clinic.example/hours" }, { url: "https://clinic.example/", title: "Clinic" }], cited: false });
  });
  it("goes along when the answer is copied", () => {
    expect(answerText({ answer: "9 to 5.", pages: [{ url: "https://clinic.example/", title: "Clinic" }] })).toBe("9 to 5.\n\nClinic: https://clinic.example/");
  });
  it("for one page says when the page said so, and nothing where that is not known", () => {
    const url = "https://baths.example/prices", said = { says: "found" as const, by: "mini" as const, parts: [{ text: "£8.50", line: "Day pass £8.50" }] };
    const at = new Date(2026, 11, 25, 9, 5).getTime(), row = { answer: "£8.50", pages: [{ url, title: "Baths" }], on: { url, title: "Baths" }, said };
    const when = new Date(at).toLocaleString([], { dateStyle: "long", timeStyle: "short" });
    expect(when).toContain("2026");
    expect(answerText({ ...row, readAt: at })).toBe(`£8.50\n\nBaths: ${url}\nRead ${when}`);
    // A look that failed later is not when the page said it.
    const [kept] = readJobs([{ ...row, id: "p", ask: "price", state: "done", startedAt: at, readAt: at, endedAt: at + 86_400_000, problem: "The site did not answer." }]) ?? [];
    expect(kept && answerText(kept)).toContain(`Read ${when}`);
    // Rows from before the time was kept.
    expect(answerText({ ...row, endedAt: at })).toContain(`Read ${when}`);
    expect(answerText({ ...row, endedAt: at, problem: "The site did not answer." })).not.toContain("Read ");
  });
});

describe("the list of jobs", () => {
  it("reads back what was stored, without what it cannot use", () => {
    const kept = job("a", { state: "done", answer: "Yes", pages: [{ url: "https://a.example/", title: "A" }], cited: true, seen: true });
    expect(readJobs(JSON.parse(JSON.stringify([kept, { id: "b" }, null, { ...job("c"), state: "odd" }])))).toEqual([kept]);
    expect(readJobs([{ ...kept, pages: [{ url: "javascript:alert(1)", title: "x" }] }])?.[0]?.pages).toBeUndefined();
    expect(readJobs(undefined)).toEqual([]);
    expect(readJobs({ jobs: [] })).toBeUndefined();
  });
  it("makes room by dropping the oldest finished job, never one under way", () => {
    const full = Array.from({ length: JOBS_KEPT }, (_, i) => job(`j${i}`, i === JOBS_KEPT - 1 ? {} : { state: "done", answer: "x" }));
    const next = addJob(full, job("new"));
    expect(next).toHaveLength(JOBS_KEPT);
    expect(next[0]?.id).toBe("new");
    expect(next.at(-1)?.id).toBe(`j${JOBS_KEPT - 1}`);
  });
  it("ends a job once", () => {
    const done = endJob(job("a", { stopping: true }), { state: "done", answer: "Yes", pages: [], cited: false }, 9, { chatId: "c1" });
    expect(done).toEqual({ ...job("a"), state: "done", endedAt: 9, answer: "Yes", chatId: "c1" });
    expect(endJob(done, { state: "failed", problem: "late" }, 10)).toBe(done);
  });
  it("puts a stopped job away by itself", () => {
    expect(endJob(job("a"), { state: "stopped" }, 9)).toMatchObject({ state: "stopped", seen: true });
  });
  it("hands back the same list when nothing changed", () => {
    const list = [job("a")];
    expect(patchJob(list, "b", (j) => ({ ...j, seen: true }))).toBe(list);
    expect(patchJob(list, "a", (j) => j)).toBe(list);
    expect(removeJob(list, "b")).toBe(list);
  });
  it("shows the job that waits for the person first, then answers in the order they came, then what is under way", () => {
    const list = [job("c"), job("b", { state: "done", answer: "2" }), job("a", { state: "done", answer: "1" }), job("z", { state: "done", answer: "0", seen: true })];
    expect(frontJob(list, new Set(["c"]))?.id).toBe("c");
    expect(frontJob(list, new Set())?.id).toBe("a");
    expect(frontJob([job("c"), job("z", { state: "done", seen: true })], new Set())?.id).toBe("c");
    expect(frontJob([job("z", { state: "done", seen: true })], new Set())).toBeUndefined();
  });
});

describe("a job in the address field", () => {
  const source = { tabs: [], history: [], bookmarks: [], engine: "duckduckgo" as const };
  const tab = (over: Record<string, unknown> = {}) => ({ id: "t1", url: "https://a.example/", title: "A", pinned: false, private: false, agent: false, lastActive: 1, ...over }) as Parameters<typeof addressSuggestions>[1];
  const kinds = (text: string, t = tab(), jobs = true) => addressSuggestions(text, t, { ...source, jobs }).map((r) => r.kind);

  it("is offered under the web search, and under Ask Mini for a question", () => {
    expect(kinds("find the opening hours of the clinic")).toEqual(["search", "job"]);
    expect(kinds("when does the clinic open")).toEqual(["ask", "job", "search"]);
  });
  it("is not offered for a plain search, an address, a private tab or an agent's tab", () => {
    expect(kinds("clinic hours")).not.toContain("job");
    expect(kinds("https://clinic.example/a b c d")).not.toContain("job");
    expect(kinds("find the opening hours of the clinic", tab({ private: true }))).not.toContain("job");
    expect(kinds("find the opening hours of the clinic", tab({ agent: true }))).not.toContain("job");
    expect(suggest("find the opening hours of the clinic", source).map((r) => r.kind)).not.toContain("job");
  });
  it("leaves what a plain Enter does as it was", () => {
    for (const text of ["find the opening hours of the clinic", "when does the clinic open"]) {
      const rows = addressSuggestions(text, tab(), { ...source, jobs: true }), plain = addressSuggestions(text, tab(), source);
      expect(enterPick(text, rows, 0, false, "duckduckgo")).toEqual(enterPick(text, plain, 0, false, "duckduckgo"));
    }
  });
  it("starts from its row or from the keys, whatever row is highlighted", () => {
    const rows = addressSuggestions("find the clinic hours", tab(), { ...source, jobs: true }), row = rows.find((r) => r.kind === "job");
    expect(resolveCommit("find the clinic hours", row, {}, "duckduckgo")).toEqual({ kind: "job", query: "find the clinic hours" });
    expect(resolveCommit("clinic", rows[0], { meta: true, shift: true }, "duckduckgo")).toEqual({ kind: "job", query: "clinic" });
    expect(resolveCommit("find the clinic hours", row, { meta: true }, "duckduckgo")).toEqual({ kind: "ask", query: "find the clinic hours" });
    expect(resolveCommit("  ", undefined, { meta: true, shift: true }, "duckduckgo")).toBeNull();
  });
  it("reads as a job from four words on, or three with a question mark", () => {
    expect(looksLikeJob("clinic opening hours")).toBe(false);
    expect(looksLikeJob("clinic opening hours?")).toBe(true);
    expect(looksLikeJob("trouver les horaires de la clinique")).toBe(true);
  });
  it("sends the person's words first, so they name the chat", () => {
    // A sentence of its own, so the chat and the run are named after it and not after what follows.
    expect(jobPrompt("find the hours").split("\n")[0]).toBe("find the hours.");
    expect(jobPrompt("when does it open?").split("\n")[0]).toBe("when does it open?");
  });
});
