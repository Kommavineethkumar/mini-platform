// The web, rewritten for you (Labs): the rewrite view. Each sentence carries a mark naming its source, hovering or focusing it
// lights that passage in the original, "What I dropped" restores passages in place, sentences that can't be grounded are set
// apart, and Show original is one press away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CondenseRequest, CondenseResult } from "@mini/types";
import type { Article } from "../core/reader";
import { settings, tabs } from "../state";
import { askAgain, closeRewrite, modelMissing, openRewrite, resetRewritesForTest, rewriteFor, rewrites, runRewrite, setAsk, type RewriteState } from "../rewrite";
import { makeRewrite } from "../core/rewrite";
import { RewriteView } from "./Rewrite";
import { DEFAULT_READER } from "./Reader";

vi.mock("../core/rewrite", async original => {
  const core = await original<typeof import("../core/rewrite")>();
  return { ...core, makeRewrite: vi.fn(core.makeRewrite) };
});

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };

const article: Article & { url: string } = {
  url: "https://rewrite-fixture.invalid/pasta", title: "Tomato pasta", byline: "", siteName: "", words: 80, minutes: 1, text: "",
  blocks: [
    { t: "p", text: "Heat the oven to 160 °C. Roast the tomatoes with garlic and oil for 55 minutes." },
    { t: "p", text: "My grandmother made this every summer in Puglia. The whole family ate it on the terrace." },
    { t: "p", text: "Boil the spaghetti for 9 minutes, then toss it with the tomatoes and a ladle of pasta water." },
  ],
};
const condenser = (answer: string) => ({
  text: vi.fn(async (r: CondenseRequest): Promise<CondenseResult> => ({ text: answer, level: r.level, words: 1, sourceWords: 1, unchanged: false })),
});

let root: HTMLElement;
const show = (c: ReturnType<typeof condenser> | null, isPrivate = false) => act(async () => {
  render(h(RewriteView, { tabId: "t1", article, prefs: DEFAULT_READER, condenser: c, isPrivate }), root);
});
const byText = (sel: string, text: string) => [...root.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.trim().startsWith(text));
const press = (el: HTMLElement | null | undefined) => act(async () => { if (!el) throw new Error("not there"); el.click(); });
const rewriteNow = async () => {
  await press(byText("button", "Rewrite"));
  await vi.waitFor(() => expect(root.querySelector(".rw-out")).not.toBeNull());
};

const ownerTabs = (first: typeof article, second?: typeof article) => {
  const owned = [{ id: "t1", url: first.url, title: first.title, private: false }];
  if (second) owned.push({ id: "t2", url: second.url, title: second.title, private: false });
  tabs.value = { tabs: owned, groups: [], activeId: "t1", rev: 0 } as unknown as typeof tabs.value;
};
beforeEach(() => { settings.value = { ...settings.value, labsRewrite: true }; ownerTabs(article); resetRewritesForTest(); root = document.createElement("div"); document.body.append(root); openRewrite("t1", article, false); });
afterEach(() => { render(null, root); root.remove(); resetRewritesForTest(); settings.value = { ...settings.value, labsRewrite: false }; tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 }; });

it("returns to the exact local Rewrite settings when preparing a result fails, then retries only on request", async () => {
  const fixture = vi.mocked(makeRewrite);
  fixture.mockClear();
  fixture.mockRejectedValueOnce(new Error("Fixture internal preparation details"));
  const c = condenser("unused");
  const ask = { mode: "goal", goal: "spaghetti", local: true } as const;
  setAsk("t1", ask);
  await show(c);
  await act(async () => {
    // Observe the controller promise even on baseline, so this red tests the stuck UI, not an unhandled rejection.
    await runRewrite("t1", article.blocks, c, false).catch(() => {});
  });
  expect(root.querySelector(".rw-wait")).toBeNull();
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Couldn’t finish this rewrite. Your settings are still here. Try again.");
  expect(root.textContent).not.toContain("Fixture internal preparation details");
  expect(root.querySelector<HTMLInputElement>('input[placeholder="What do you want from this page?"]')?.value).toBe(ask.goal);
  expect(rewriteFor("t1", article)?.ask).toEqual(ask);
  expect(fixture).toHaveBeenCalledOnce();
  expect(c.text).not.toHaveBeenCalled();
  await rewriteNow();
  expect(fixture).toHaveBeenCalledTimes(2);
  expect(c.text).not.toHaveBeenCalled();
  expect(root.querySelector(".rw-by")?.textContent).toBe("On this device");
  expect(root.querySelector('[role="alert"]')).toBeNull();
});

it.each(["newer settings", "closed"] as const)("ignores an exceptional local Rewrite result after %s", async (change) => {
  let refuse!: (reason: Error) => void;
  const pending = new Promise<Awaited<ReturnType<typeof makeRewrite>>>((_, reject) => { refuse = reject; });
  vi.mocked(makeRewrite).mockClear().mockReturnValueOnce(pending);
  const oldAsk = { mode: "shorter", local: true } as const;
  setAsk("t1", oldAsk);
  await show(null);
  const run = runRewrite("t1", article.blocks, null, false).catch(() => {});
  try {
    await vi.waitFor(() => expect(makeRewrite).toHaveBeenCalledOnce());
    const newAsk = { mode: "plainer", local: true } as const;
    await act(() => {
      if (change === "closed") closeRewrite("t1");
      else { askAgain("t1"); setAsk("t1", newAsk); }
    });
    await act(async () => { refuse(new Error("Fixture superseded")); await run; });
    expect(root.querySelector('[role="alert"]')).toBeNull();
    const current = rewriteFor("t1", article);
    if (change === "closed") expect(current).toBeUndefined();
    else expect(current).toMatchObject({ ask: newAsk, status: "asking" });
    expect(makeRewrite).toHaveBeenCalledOnce();
  } finally { refuse(new Error("Fixture cleanup")); await run; }
});

it("asks first, then shows the model's rewrite with a source mark on every sentence, and sets apart what it can't ground", async () => {
  const c = condenser("Heat the oven to 160 °C. This recipe won a prize in Rome. Boil the spaghetti for 9 minutes and toss it with the tomatoes.");
  await show(c);
  expect(c.text).not.toHaveBeenCalled();
  expect(root.textContent).toContain("The article goes to your model to shorten");
  await rewriteNow();
  const out = must(root.querySelector(".rw-out"));
  const marks = [...out.querySelectorAll<HTMLButtonElement>(".rw-mark")];
  expect(marks.map((m) => m.textContent)).toEqual(["¶1", "¶3"]);
  expect(marks[0].getAttribute("aria-label")).toBe("From the original, paragraph 1: Heat the oven to 160 °C.");
  // The ungrounded sentence is never part of the rewrite; it waits, struck through, under a plain warning.
  const body = [...out.querySelectorAll("p")].map((p) => p.textContent).join(" ");
  expect(body).not.toContain("prize in Rome");
  const unchecked = must(root.querySelector(".rw-unchecked"));
  expect(unchecked.querySelector("summary")?.textContent).toBe("1 sentence Mini couldn't find in the page");
  expect(unchecked.querySelector("s")?.textContent).toBe("This recipe won a prize in Rome.");
  expect(root.querySelector(".rw-by")?.textContent).toBe("By your model");
});

it("lights the source passage in the original when a sentence's mark is focused or the sentence hovered", async () => {
  await show(condenser("Heat the oven to 160 °C. Boil the spaghetti for 9 minutes and toss it with the tomatoes."));
  await rewriteNow();
  const lit = () => [...root.querySelectorAll(".rw-src .lit")].map((e) => e.textContent?.trim());
  expect(lit()).toEqual([]);
  const mark = must(root.querySelector<HTMLButtonElement>(".rw-mark"));
  await act(async () => { mark.dispatchEvent(new FocusEvent("focus")); });
  expect(lit()).toEqual(["Heat the oven to 160 °C."]);
  expect(root.querySelector(".rw-s.lit")).not.toBeNull();
  await act(async () => { mark.dispatchEvent(new FocusEvent("blur")); });
  expect(lit()).toEqual([]);
  const second = root.querySelectorAll<HTMLElement>(".rw-out .rw-s")[1];
  await act(async () => { second.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
  expect(lit()[0]).toContain("Boil the spaghetti");
});

it("does not carry a hovered source highlight into another already-ready rewrite", async () => {
  const ready = (title: string, text: string, run: number) => {
    const item = { ...article, url: `https://rewrite-fixture.invalid/${run}`, title,
      blocks: [{ t: "p" as const, text }] };
    const ask = { mode: "shorter", local: true } as const;
    const words = text.split(/\s+/).length;
    return { article: item, front: true, ask, status: "ready", restored: [], run, rewrite: {
      ask, engine: "local",
      sentences: [{ id: 0, block: 0, para: 1, start: 0, end: text.length, text, kind: "p" }],
      paragraphs: [{ sentences: [{ text, sources: [0] }] }],
      unchecked: [], dropped: [], sourceWords: words, words,
    } } satisfies RewriteState;
  };
  const firstText = "The archive opens at noon.";
  const secondText = "The garden opens at dawn.";
  const first = ready("Archive notes", firstText, 101);
  const second = ready("Garden notes", secondText, 102);
  const preparing = vi.mocked(makeRewrite);
  preparing.mockClear();
  ownerTabs(first.article, second.article);
  rewrites.value = { t1: first, t2: second };
  const present = (tabId: string, current: typeof first) => act(() => {
    render(h(RewriteView, { tabId, article: current.article, prefs: DEFAULT_READER, condenser: null, isPrivate: false }), root);
  });
  const lit = () => [...root.querySelectorAll(".rw-src .lit")].map(el => el.textContent?.trim());
  const hover = () => act(() => {
    must(root.querySelector(".rw-out .rw-s"), "rendered rewrite sentence").dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
  });

  await present("t1", first);
  expect(lit()).toEqual([]);
  await hover();
  expect(lit()).toEqual([firstText]);
  expect(root.querySelector(".rw-out .rw-s.lit")).not.toBeNull();

  // Main presents another ready rewrite in the same position when the selected tab changes without a pointer move.
  await present("t2", second);
  expect(root.querySelector(".rw-out h1")?.textContent).toBe(second.article.title);
  const arrivedLit = lit();
  const arrivedOutputLit = root.querySelector(".rw-out .rw-s.lit") !== null;
  await present("t1", first);
  const returnedLit = lit();
  await present("t2", second);
  await hover();
  expect(lit()).toEqual([secondText]);
  expect(preparing).not.toHaveBeenCalled();
  expect(rewrites.peek()).toEqual({ t1: first, t2: second });
  expect(arrivedLit).toEqual([]);
  expect(arrivedOutputLit).toBe(false);
  expect(returnedLit).toEqual([]);
});

it("keeps an unchecked-sentence disclosure open only for the same ready rewrite", async () => {
  const ready = (title: string, text: string, unchecked: string, run: number) => {
    const item = { ...article, url: `https://rewrite-fixture.invalid/disclosure-${run}`, title,
      blocks: [{ t: "p" as const, text }] };
    const ask = { mode: "shorter", local: false } as const;
    const words = text.split(/\s+/).length;
    return { article: item, front: true, ask, status: "ready", restored: [], run, rewrite: {
      ask, engine: "model",
      sentences: [{ id: 0, block: 0, para: 1, start: 0, end: text.length, text, kind: "p" }],
      paragraphs: [{ sentences: [{ text, sources: [0] }] }],
      unchecked: [{ text: unchecked, why: "Not in the fixture article." }], dropped: [], sourceWords: words, words,
    } } satisfies RewriteState;
  };
  const oldUnchecked = "The archive has a hidden ballroom.";
  const nextUnchecked = "The garden has a hidden lantern.";
  const first = ready("Archive notes", "The archive opens at noon.", oldUnchecked, 201);
  const second = ready("Garden notes", "The garden opens at dawn.", nextUnchecked, 202);
  const preparing = vi.mocked(makeRewrite);
  preparing.mockClear();
  ownerTabs(first.article, second.article);
  rewrites.value = { t1: first, t2: second };
  const present = (tabId: string, current: typeof first, size = DEFAULT_READER.size) => act(() => {
    render(h(RewriteView, { tabId, article: current.article, prefs: { ...DEFAULT_READER, size }, condenser: null, isPrivate: false }), root);
  });
  const disclosure = () => must(root.querySelector<HTMLDetailsElement>("details.rw-unchecked"), "unchecked sentence disclosure");

  await present("t1", first);
  expect(disclosure().querySelector("s")?.textContent).toBe(oldUnchecked);
  expect(disclosure().open).toBe(false);
  disclosure().open = true;
  expect(disclosure().open).toBe(true);

  const changedSize = DEFAULT_READER.size + 2;
  await present("t1", first, changedSize);
  expect(root.querySelector<HTMLElement>(".rw-out")?.style.fontSize).toBe(`${changedSize}px`);
  expect(disclosure().open).toBe(true);

  await present("t2", second, changedSize);
  expect(root.querySelector(".rw-out h1")?.textContent).toBe(second.article.title);
  expect(disclosure().querySelector("s")?.textContent).toBe(nextUnchecked);
  const arrivedOpen = disclosure().open;
  disclosure().open = true;
  expect(disclosure().open).toBe(true);
  expect(preparing).not.toHaveBeenCalled();
  expect(rewrites.peek()).toEqual({ t1: first, t2: second });
  expect(arrivedOpen).toBe(false);

  const freshUnchecked = "The garden has a hidden reservoir.";
  const nextRun = { ...second, run: 203, rewrite: {
    ...second.rewrite, unchecked: [{ text: freshUnchecked, why: "Still not in the fixture article." }],
  } };
  await act(() => { rewrites.value = { t1: first, t2: nextRun }; });
  await present("t2", nextRun, changedSize);
  expect(disclosure().querySelector("s")?.textContent).toBe(freshUnchecked);
  expect(disclosure().open).toBe(false);
  expect(preparing).not.toHaveBeenCalled();
  expect(rewrites.peek()).toEqual({ t1: first, t2: nextRun });
});

it("lists what it dropped, restores a passage where it stood and drops it again", async () => {
  await show(condenser("Heat the oven to 160 °C. Boil the spaghetti for 9 minutes and toss it with the tomatoes."));
  await rewriteNow();
  const drops = must(root.querySelector(".rw-drops"));
  expect(drops.querySelector("h3")?.textContent).toBe("What I dropped");
  const grandma = must([...drops.querySelectorAll("li")].find((li) => li.textContent?.includes("My grandmother")));
  expect(grandma.textContent).toContain("Left out of the rewrite · ¶2");
  const restore = must(grandma.querySelector<HTMLButtonElement>("button"));
  expect(restore.getAttribute("aria-label")).toMatch(/^Restore: My grandmother/);
  const before = root.querySelector(".rw-stat")?.textContent;
  await press(restore);
  const items = [...root.querySelectorAll(".rw-out > p, .rw-out > .rw-restored")];
  const at = items.findIndex((e) => e.classList.contains("rw-restored"));
  expect(items[at].textContent).toContain("Restored from the original");
  expect(items[at].textContent).toContain("My grandmother made this every summer in Puglia.");
  // Paragraph 2 of the page goes back between what came from paragraphs 1 and 3.
  expect(items[at - 1]?.textContent).toContain("Heat the oven");
  expect(items[at + 1]?.textContent).toContain("Boil the spaghetti");
  expect(root.querySelector(".rw-stat")?.textContent).not.toBe(before);
  await press(byText(".rw-restored button", "Drop again"));
  expect(root.querySelector(".rw-out .rw-restored")).toBeNull();
});

it.each([false, true])("keeps keyboard focus when dropping a restored passage (newer focus: %s)", async (moveElsewhere) => {
  const c = condenser("Heat the oven to 160 °C. Boil the spaghetti for 9 minutes, then toss it with the tomatoes and a ladle of pasta water.");
  await show(c);
  await rewriteNow();
  const rows = [...root.querySelectorAll<HTMLElement>(".rw-drops-list li")];
  expect(rows.length).toBeGreaterThan(1);
  const row = must(rows.find((item) => item.textContent?.includes("My grandmother")));
  const button = must(row.querySelector<HTMLButtonElement>("button"));
  await press(button);
  const drop = must(byText(".rw-restored button", "Drop again"));
  const elsewhere = must(byText("button", "Show original"));
  drop.focus();
  expect(document.activeElement === drop).toBe(true);
  await act(() => {
    drop.click();
    if (moveElsewhere) elsewhere.focus();
  });
  expect(root.querySelector(".rw-out .rw-restored")).toBeNull();
  expect(button.textContent).toBe("Restore");
  expect(c.text).toHaveBeenCalledTimes(1);
  expect(document.activeElement === (moveElsewhere ? elsewhere : button)).toBe(true);
});

it("keeps a local ask on this device and says so; Plainer never calls the model", async () => {
  const c = condenser("unused");
  await show(c);
  await press(byText("button", "Plainer"));
  expect(root.textContent).toContain("your model can shorten a page but not reword it");
  await rewriteNow();
  expect(c.text).not.toHaveBeenCalled();
  expect(root.querySelector(".rw-by")?.textContent).toBe("On this device");
});

it.each([
  { label: "complex prose", block: { t: "p", text: "The review is open; the draft is ready; the team can read it." }, canRestore: true },
  { label: "a heading only", block: { t: "h", text: "Project review", level: 2 }, canRestore: false },
] satisfies { label: string; block: Article["blocks"][number]; canRestore: boolean }[])(
  "reports no passages selected by Plainer for $label", async ({ block, canRestore }) => {
    const source = { ...article, blocks: [block] };
    const c = condenser("This condenser should not run.");
    resetRewritesForTest();
    openRewrite("t1", source, false);
    await act(async () => { render(h(RewriteView, { tabId: "t1", article: source, prefs: DEFAULT_READER, condenser: c, isPrivate: false }), root); });
    await press(byText("button", "Plainer"));
    await rewriteNow();
    expect(c.text).not.toHaveBeenCalled();
    expect(root.querySelector(".rw-by")?.textContent).toBe("On this device");
    expect(root.querySelector('.rw-src[aria-label="The original"]')?.textContent).toContain(block.text);
    expect(root.querySelector(".rw-out .rw-s")).toBeNull();
    expect(!!root.querySelector('.rw-drops button[aria-label^="Restore:"]')).toBe(canRestore);
    if (!canRestore) expect(root.querySelector(".rw-drops .rw-empty")?.textContent).toBe("Nothing was rewritten.");
    const status = must(root.querySelector(".rw-status")).textContent ?? "";
    expect(status).toContain("Plainer didn’t find any sentences to keep. The original is unchanged.");
    expect(status).not.toContain("could be found");
    expect(status).not.toContain("This page has no text");
    expect(root.querySelector(".rw-drops")?.textContent).not.toContain("Every passage");
  },
);

it("needs a goal before it rewrites for one, and keeps the goal's matching passages", async () => {
  const c = condenser("Boil the spaghetti for 9 minutes, then toss it with the tomatoes and a ladle of pasta water.");
  await show(c);
  await press(byText("button", "For a goal"));
  expect(must(byText("button", "Rewrite")).hasAttribute("disabled")).toBe(true);
  await act(async () => { setAsk("t1", { ...must(rewriteFor("t1", article)).ask, goal: "pasta water" }); });
  await rewriteNow();
  expect(c.text.mock.calls[0][0].keep).toEqual(["Boil the spaghetti for 9 minutes, then toss it with the tomatoes and a ladle of pasta water."]);
  expect(root.querySelector(".rw-out .rm")?.textContent).toContain("For a goal: pasta water");
});

it("waits for a composing goal to finish before starting a rewrite", async () => {
  const matching = "Boil the spaghetti for 9 minutes, then toss it with the tomatoes and a ladle of pasta water.";
  const c = condenser(matching);
  await show(c);
  await press(byText("button", "For a goal"));
  const goal = must(root.querySelector<HTMLInputElement>(".rw-ask input[type=text]"));
  const form = must(goal.form);
  const submit = () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); };
  await act(() => {
    goal.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    goal.value = "oven";
    goal.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
  });
  await act(submit);
  expect(rewriteFor("t1", article)?.status).toBe("asking");
  expect(c.text).not.toHaveBeenCalled();

  await act(() => {
    goal.value = "pasta water";
    goal.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    submit();
  });
  await vi.waitFor(() => expect(c.text).toHaveBeenCalledOnce());
  expect(c.text.mock.calls[0][0].keep).toEqual([matching]);
});

it("keeps each tab’s finished rewrite goal independent of an unfinished composition", async () => {
  const second = { ...article, url: "https://rewrite-fixture.invalid/rails", title: "Rail notes",
    blocks: [{ t: "p" as const, text: "The next ferry leaves from the east platform." }] };
  ownerTabs(article, second);
  openRewrite("t2", second, false);
  setAsk("t2", { mode: "goal", goal: "ferry", local: true });
  setAsk("t1", { mode: "goal", goal: "pasta water", local: true });
  await show(null);
  const goal = () => must(root.querySelector<HTMLInputElement>(".rw-ask input[type=text]"));
  const first = goal();
  await act(() => {
    first.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    first.value = "oven";
    first.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
  });
  expect(must(byText("button", "Rewrite")).hasAttribute("disabled")).toBe(true);

  await act(() => { render(h(RewriteView, { tabId: "t2", article: second, prefs: DEFAULT_READER, condenser: null, isPrivate: false }), root); });
  expect(goal().value).toBe("ferry");
  expect(must(byText("button", "Rewrite")).hasAttribute("disabled")).toBe(false);
  await rewriteNow();
  expect(root.querySelector(".rw-out")?.textContent).toContain("The next ferry leaves from the east platform.");
  expect(rewriteFor("t1", article)?.status).toBe("asking");

  await show(null);
  expect(goal().value).toBe("pasta water");
  expect(goal()).not.toBe(first);
  expect(must(byText("button", "Rewrite")).hasAttribute("disabled")).toBe(false);
});

it("offers only rewrites on this device once the model didn't answer, and says why", async () => {
  modelMissing.value = "no model is set up";
  const c = condenser("unused");
  await show(c);
  expect(root.textContent).toContain("Your model didn't answer last time (no model is set up)");
  expect(root.textContent).not.toContain("Only on this device");
  await rewriteNow();
  expect(c.text).not.toHaveBeenCalled();
});

it("shows the original in one press, and draws nothing for a private tab", async () => {
  await show(null);
  await press(byText("button", "Show original"));
  expect(rewriteFor("t1", article)?.front).toBe(false);
  await show(null, true);
  expect(root.innerHTML).toBe("");
});

it("announces the outcome in a status region that is there before its text, and moves focus to the result's heading", async () => {
  const c = condenser("Heat the oven to 160 °C. This recipe won a prize in Rome.");
  await show(c);
  const region = must(root.querySelector<HTMLElement>('[role="status"].rw-status'));
  expect(region.textContent).toBe("");
  await rewriteNow();
  expect(root.querySelector('[role="status"].rw-status')).toBe(region);
  expect(document.activeElement).toBe(root.querySelector("h1.rt"));
});

it.each([
  { mode: "shorter", label: "Shorter", newerFocus: false },
  { mode: "plainer", label: "Plainer", newerFocus: false },
  { mode: "shorter", label: "Shorter", newerFocus: true },
] as const)("keeps keyboard focus when changing a $label rewrite (newer focus: $newerFocus)", async ({ mode, label, newerFocus }) => {
  const outside = document.body.appendChild(document.createElement("input"));
  try {
    setAsk("t1", { mode });
    await show(null);
    await rewriteNow();
    const change = must(byText("button", "Change"), "Change rewrite");
    change.focus();
    expect(document.activeElement === change).toBe(true);
    await act(() => {
      change.click();
      if (newerFocus) outside.focus();
    });
    const selected = must(root.querySelector<HTMLButtonElement>('.rw-ask [role="tab"][aria-selected="true"]'));
    expect(selected.textContent).toBe(label);
    expect(change.isConnected).toBe(false);
    expect(document.activeElement === (newerFocus ? outside : selected)).toBe(true);
    expect(rewriteFor("t1", article)?.status).toBe("asking");
    expect(root.querySelector(".rw-wait")).toBeNull();
  } finally { outside.remove(); }
});

it("keeps the user's new keyboard focus when a rewrite finishes in the background", async () => {
  const c = condenser("unused");
  let finish = () => {};
  c.text.mockImplementationOnce((r) => new Promise<CondenseResult>((resolve) => {
    finish = () => resolve({ text: "Heat the oven to 160 °C.", level: r.level, words: 1, sourceWords: 1, unchanged: false });
  }));
  const elsewhere = document.createElement("input");
  document.body.append(elsewhere);
  try {
    await show(c);
    await press(byText("button", "Rewrite"));
    expect(root.querySelector(".rw-wait")).not.toBeNull();
    await vi.waitFor(() => expect(c.text).toHaveBeenCalledOnce());
    elsewhere.focus();
    await act(async () => { finish(); });
    await vi.waitFor(() => expect(root.querySelector(".rw-out")).not.toBeNull());
    expect(document.activeElement).toBe(elsewhere);
  } finally { finish(); elsewhere.remove(); }
});

it("only focuses a newly completed rewrite in the same displayed tab and run", async () => {
  const ready = (item: typeof article, text: string, run: number) => {
    const ask = { mode: "shorter", local: true } as const;
    const words = text.split(/\s+/).length;
    return { article: item, front: true, ask, status: "ready", restored: [], run, rewrite: {
      ask, engine: "local",
      sentences: [{ id: 0, block: 0, para: 1, start: 0, end: text.length, text, kind: "p" }],
      paragraphs: [{ sentences: [{ text, sources: [0] }] }],
      unchecked: [], dropped: [], sourceWords: words, words,
    } } satisfies RewriteState;
  };
  const other = { ...article, url: "https://rewrite-fixture.invalid/garden", title: "Garden notes",
    blocks: [{ t: "p" as const, text: "The garden opens at dawn." }] };
  const first = ready(article, "Heat the oven to 160 °C.", 101);
  const second = ready(other, "The garden opens at dawn.", 102);
  const working = { ...first, status: "working", rewrite: undefined } satisfies RewriteState;
  const preparing = vi.mocked(makeRewrite);
  preparing.mockClear();
  ownerTabs(article, other);
  rewrites.value = { t1: working, t2: second };
  const present = (tabId: string, item: typeof article) => act(async () => {
    render(h(RewriteView, { tabId, article: item, prefs: DEFAULT_READER, condenser: null, isPrivate: false }), root);
  });

  await present("t1", article);
  expect(root.querySelector(".rw-wait")).not.toBeNull();
  expect(document.activeElement).toBe(document.body);
  await present("t2", other);
  const headingB = must(root.querySelector<HTMLElement>("h1.rt"), "already-ready garden heading");
  expect(headingB.textContent).toBe(other.title);
  const focusOnArrival = document.activeElement;
  headingB.blur();

  await present("t1", article);
  expect(root.querySelector(".rw-wait")).not.toBeNull();
  expect(document.activeElement).toBe(document.body);
  await act(() => { rewrites.value = { ...rewrites.peek(), t1: first }; });
  const headingA = must(root.querySelector<HTMLElement>("h1.rt"), "newly completed heading");
  expect(headingA.textContent).toBe(article.title);
  expect(document.activeElement).toBe(headingA);
  const outside = document.body.appendChild(document.createElement("button"));
  try {
    await act(() => { rewrites.value = { ...rewrites.peek(), t1: { ...working, run: 103 } }; });
    expect(root.querySelector(".rw-wait")).not.toBeNull();
    outside.focus();
    expect(document.activeElement).toBe(outside);
    await present("t2", other);
    expect(root.querySelector("h1.rt")?.textContent).toBe(other.title);
    expect(document.activeElement).toBe(outside);
  } finally { outside.remove(); }

  expect(rewrites.peek().t2).toBe(second);
  expect(preparing).not.toHaveBeenCalled();
  expect(focusOnArrival).toBe(document.body);
});

it("announces why a model answer with nothing in the page is not shown, in the same region", async () => {
  await show(condenser("Aliens landed in Rome."));
  await rewriteNow();
  expect(must(root.querySelector(".rw-status")).textContent).toContain("Your model's answer was not usable");
  expect(root.querySelectorAll(".rw-out .rw-mark").length).toBeGreaterThan(0);
});

it("says plainly that a page with no text has nothing to rewrite, and offers nothing that cannot work", async () => {
  const empty = { ...article, blocks: [{ t: "figure", text: "A picture", alt: "" }] } as Article & { url: string };
  resetRewritesForTest();
  openRewrite("t1", empty, false);
  await act(async () => { render(h(RewriteView, { tabId: "t1", article: empty, prefs: DEFAULT_READER, condenser: null, isPrivate: false }), root); });
  await rewriteNow();
  const status = must(root.querySelector(".rw-status")).textContent ?? "";
  expect(status).toContain("This page has no text to rewrite.");
  expect(status).not.toContain("could be found");
  expect(byText("button", "Change")).toBeUndefined();
  expect(root.querySelector(".rw-drops")).toBeNull();
});

describe("Rewrite goal focus in the hosted view", () => {
  it("uses the explicitly selected goal tab to focus the input without an HTML autofocus attribute", async () => {
    await show(null);
    const target=must(byText("button","For a goal"));
    target.focus();
    await press(target);
    const goal=must(root.querySelector<HTMLInputElement>('.rw-ask input[type="text"]'));
    expect(goal.hasAttribute("autofocus")).toBe(false);
    expect(document.activeElement).toBe(goal);
  });

  it("does not use auto focus to steal a user's newer focus after goal selection", async () => {
    const outside=document.body.appendChild(document.createElement("input"));
    try {
      await show(null);
      const target=must(byText("button","For a goal")); target.focus();
      await act(()=> { target.click(); outside.focus(); });
      expect(root.querySelector<HTMLInputElement>('.rw-ask input[type="text"]')?.hasAttribute("autofocus")).toBe(false);
      expect(document.activeElement).toBe(outside);
    } finally { outside.remove(); }
  });

  it("preserves roving keyboard focus on the newly selected goal tab", async () => {
    await show(null);
    const first=must(byText("button","Shorter")), goalTab=must(byText("button","For a goal"));
    first.focus();
    await act(()=> { first.dispatchEvent(new KeyboardEvent("keydown",{key:"End",bubbles:true})); });
    await vi.waitFor(()=> expect(goalTab.getAttribute("aria-selected")).toBe("true"));
    await vi.waitFor(()=> expect(document.activeElement).toBe(goalTab));
    expect(root.querySelector<HTMLInputElement>('.rw-ask input[type="text"]')?.hasAttribute("autofocus")).toBe(false);
  });

  it("a retained goal opening or a restored tab must not acquire focus without a current user gesture", async () => {
    const outside=document.body.appendChild(document.createElement("input"));
    try {
      outside.focus();
      setAsk("t1",{mode:"goal",goal:"oven",local:true});
      await show(null);
      const goal=must(root.querySelector<HTMLInputElement>('.rw-ask input[type="text"]'));
      expect(goal.value).toBe("oven");
      expect(goal.hasAttribute("autofocus")).toBe(false);
      expect(document.activeElement).toBe(outside);
    } finally { outside.remove(); }
  });

  it.each([false,true])("returns focused Change to its goal only if no newer focus is owned (%s)", async newerFocus => {
    const outside=document.body.appendChild(document.createElement("input"));
    try {
      setAsk("t1",{mode:"goal",goal:"oven",local:true});
      await show(null);await rewriteNow();
      const change=must(byText("button","Change"));
      change.focus();
      await act(()=> { change.click(); if(newerFocus) outside.focus(); });
      const goal=must(root.querySelector<HTMLInputElement>('.rw-ask input[type="text"]'));
      expect(goal.value).toBe("oven");
      expect(change.isConnected).toBe(false);
      expect(goal.hasAttribute("autofocus")).toBe(false);
      expect(document.activeElement).toBe(newerFocus?outside:goal);
    } finally { outside.remove(); }
  });
});
