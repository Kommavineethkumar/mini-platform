// @vitest-environment happy-dom
// The person's words on the screen: fewer like this, the page that holds them, and the trace that New leaves of what did not come.
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import type { Sample } from "../lab/data";
import { all, button, calls, host, key, must, press, row, settle, start, stop, type } from "./ui.setup";
afterEach(() => { vi.useRealTimers(); stop(); });

const LEDGER = (n: number) => `post:harbourledger:ledger-${n}`;
const text = () => document.body.textContent ?? "";
const there = (id: string) => document.querySelector(`[data-row="${id}"]`) !== null;
const dialog = () => document.querySelector('[role="dialog"]');
const toast = () => must(document.querySelector(".mini-toast, .mini-toasts"), "toast").textContent ?? "";
const menuItem = (name: string) => must(all('[role="menuitem"]').find((m) => m.textContent?.includes(name)), name);
const words = (...list: [kind: "watched" | "left" | "only", text: string, siteId?: string][]) => (s: Sample) => { s.words = list.map(([kind, t, siteId], i) => ({ id: `w${i}`, kind, text: t, ...(siteId ? { siteId } : {}), addedAt: 100 - i })); };

it("a person who never uses it sees one more row in the menu, and nothing else", async () => {
  await start();
  await press("More");
  expect(all('[role="menuitem"]').filter((m) => /words/i.test(m.textContent ?? ""))).toHaveLength(1);
  expect(all('[role="menuitem"]').length).toBeLessThanOrEqual(10);
  await key("Escape");
  expect(text()).not.toMatch(/left out|Watched/i);
});

it("F on a row offers what the post has; one press leaves it out, and Undo brings it back", async () => {
  await start();
  row(LEDGER(0)).focus();
  await key("f");
  expect(dialog()?.textContent).toContain("Fewer like this");
  expect(all(".fewer-group button").map((b) => b.textContent)).toEqual(["Council", "Harbour", "votes", "lighthouse"]);
  await press("Council");
  await settle(300);
  expect(calls("articles.words.add.v1")).toEqual([{ kind: "left", text: "Council", siteId: "harbourledger" }]);
  expect([dialog(), there(LEDGER(0))]).toEqual([null, false]);
  expect(toast()).toContain("Left out: “Council”, from The Harbour Ledger.");
  // The row is gone, and the keyboard is on the one that took its place.
  expect(document.activeElement).toBe(row(LEDGER(1)));
  await press("Undo");
  expect(there(LEDGER(0))).toBe(true);
  expect(host.now.data.words).toEqual([]);
});

it("for all sites when the person says so, from the article's menu too", async () => {
  await start({ change: (s) => { s.posts = s.posts.map((p) => (p.id === "limpet" ? { ...p, topics: ["Weather"] } : p)); } });
  await press(row("post:tidepoolnotes:limpet"));
  await press("More for this article");
  await press(menuItem("Fewer like this"));
  await press("All sites");
  await press("Weather");
  expect(calls("articles.words.add.v1")).toEqual([{ kind: "left", text: "Weather" }]);
  // The article stays open: only New changes.
  expect(document.querySelector(".pane h1")?.textContent).toBe("The limpet that goes home");
  await key("Escape");
  expect([there("post:tidepoolnotes:limpet"), there(LEDGER(9))]).toEqual([false, false]);
});

it("does not offer what is watched for, and says that it still comes", async () => {
  await start({ change: words(["watched", "council"]) });
  row(LEDGER(0)).focus();
  await key("f");
  expect(all(".fewer-group button").map((b) => b.textContent)).toEqual(["Harbour", "votes", "lighthouse"]);
  expect(dialog()?.textContent).toContain("You watch for council. Posts that mention it still come.");
  await press("Write a word yourself");
  expect(document.activeElement?.textContent).toBe("The Harbour Ledger");
});

it("the menu of a row opens with the mouse and is no Tab stop", async () => {
  await start();
  const more = must(row(LEDGER(1)).closest(".row")?.querySelector<HTMLElement>(".row-more button"));
  expect(more.tabIndex).toBe(-1);
  await press(more);
  await press(menuItem("Mark as read"));
  expect(row(LEDGER(1)).closest(".row")?.hasAttribute("data-dim")).toBe(true);
});

it("New ends with how many were left out today, and shows them", async () => {
  // At midday: just after midnight, what came some minutes ago is yesterday's.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date().setHours(12, 0, 0, 0) });
  await start({ change: words(["left", "council"], ["left", "ferry"]) });
  const n = all(".to-left")[0];
  expect(n?.textContent).toMatch(/^\d left out by your words today$/);
  await press(must(n));
  expect(document.activeElement?.textContent).toBe("Left out by your words");
  expect(row(LEDGER(0)).closest(".row")?.textContent).toContain("Left out: council");
  expect(row(LEDGER(0)).closest(".row")?.textContent).toContain("The Harbour Ledger");
  await press(row(LEDGER(0)));
  expect(document.querySelector(".pane h1")?.textContent).toMatch(/^Council votes/);
  await key("Escape");
  expect(document.activeElement).toBe(row(LEDGER(0)));
  await key("Escape");
  expect(document.activeElement).toBe(document.querySelector(".to-left"));
  expect(there(LEDGER(0))).toBe(false);
});

it("a word that is watched for comes first, also from the fold, and says why", async () => {
  await start({ change: words(["watched", "umbrellas"], ["left", "gale"]) });
  expect(all("[data-row]")[0]).toBe(row(LEDGER(5)));
  expect(row(LEDGER(5)).closest(".row")?.textContent).toContain("You watch for: umbrellas");
  expect(all(`[data-row="${LEDGER(5)}"]`)).toHaveLength(1);
  // J goes on in the order that is drawn.
  await press(row(LEDGER(5)));
  await key("j");
  expect(document.querySelector(".pane h1")?.textContent).toBe("The limpet that goes home");
});

it("many posts with a watched word are folded after eight", async () => {
  await start({ change: words(["watched", "full report"]) });
  const fold = must(document.querySelector<HTMLElement>('[data-row="more:watched"]'));
  expect(all('section[aria-labelledby="watched"] [data-row^="post:"]')).toHaveLength(8);
  await press(fold);
  expect(all('section[aria-labelledby="watched"] [data-row^="post:"]').length).toBeGreaterThan(10);
});

it("the page: add with Enter, see what a word caught, remove, undo, and the keyboard is never lost", async () => {
  await start();
  await press("More");
  await press(menuItem("Words to watch or leave out"));
  expect(document.activeElement?.textContent).toBe("Your words");
  await type("A word to watch for", "ferry");
  await key("Enter", must(document.querySelector('[aria-label="A word to watch for"]')));
  await type("A word to leave out", "council");
  await press("Leave out");
  await type("A word to leave out", "ferry");
  await press("Leave out");
  expect(calls("articles.words.add.v1")).toEqual([{ kind: "watched", text: "ferry" }, { kind: "left", text: "council" }, { kind: "left", text: "ferry" }]);
  const list = all(".word").map((w) => w.textContent);
  expect(list[0]).toBe("ferry2 posts in two weeks");
  expect(list[1]).toBe("ferry2 posts in two weeksYou also watch for this, so its posts still come.");
  expect(list[2]).toMatch(/^council\d posts? in two weeks$/);
  expect(text()).toContain("A post with a word you watch for always comes, whatever you leave out.");
  await press(must(document.querySelector<HTMLElement>('[aria-labelledby="words-left"] .word button')));
  await settle(30);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove council");
  await press("Remove council");
  await settle(30);
  expect(document.activeElement).toBe(document.querySelector('[aria-label="A word to leave out"]'));
  expect(toast()).toContain("Removed “council”.");
  expect(toast()).toContain("back under New.");
  await press(must(all("button").filter((b) => b.textContent === "Undo").find((b) => b.closest(".mini-toast")?.textContent?.includes("Removed “council”"))));
  expect(host.now.data.words.map((w) => w.text)).toEqual(["ferry", "council"]);
  await press("Back");
  expect(document.querySelector(".words")).toBeNull();
  expect(document.activeElement?.hasAttribute("data-row")).toBe(true);
});

it("a word added with its button leaves the keyboard on the field for the next one, or on the button when it was not kept", async () => {
  await start({ params: { words: true } });
  const field = () => must(document.querySelector<HTMLInputElement>('[aria-label="A word to leave out"]'));
  await type("A word to leave out", "council");
  await press("Leave out");
  expect(calls("articles.words.add.v1")).toHaveLength(1);
  expect([field().value, document.activeElement]).toEqual(["", field()]);
  host.now.fail.set("articles.words.add.v1", new Error("The disk is full."));
  await type("A word to leave out", "ferry");
  await press("Leave out");
  expect([field().value, document.activeElement?.textContent]).toEqual(["ferry", "Leave out"]);
});

it("says what is wrong with a word before anything is sent", async () => {
  await start({ params: { words: true } });
  await type("A word to leave out", "a");
  await press("Leave out");
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/at least two/);
  expect(calls("articles.words.add.v1")).toEqual([]);
});

it("a site followed for a few words: chosen from its page, and said there", async () => {
  await start({ params: { tab: "sites" } });
  await press(row("site:harbourledger"));
  await press("Site options");
  await press(menuItem("Choose posts by words"));
  await type("A word you follow this site for", "ferry");
  await press(must(all('[aria-labelledby="words-only"] button').find((b) => b.textContent === "Add")));
  expect(calls("articles.words.add.v1")).toEqual([{ kind: "only", text: "ferry", siteId: "harbourledger" }]);
  await press("Back");
  expect(text()).toContain("Only posts that mention ferry come under New.");
  expect(document.activeElement).toBe(document.querySelector(".to-words"));
  expect(row(LEDGER(0)).closest(".row")?.textContent).toContain("Has none of your words for this site");
  await press("New");
  expect([there(LEDGER(0)), there(LEDGER(1))]).toEqual([false, true]);
});

it("the short version holds what New holds, watched first", async () => {
  await start({ change: words(["watched", "umbrellas"], ["left", "council"]), settings: { labsShort: true } });
  await press("The short version");
  await settle(30);
  expect(document.querySelector(".brief-site")?.textContent).toBe("Watched");
  expect(document.querySelector(".brief .row")?.textContent).toContain("You watch for: umbrellas");
  expect(document.querySelector(".brief")?.textContent).not.toContain("Council votes");
  // Also when a word is left out while it is open.
  row(LEDGER(1)).focus();
  await key("f");
  await press("timetable");
  await settle(300);
  expect([document.querySelector(".brief") !== null, there(LEDGER(1))]).toEqual([true, false]);
});

it("a word that cannot be kept changes nothing, and says so", async () => {
  await start({ host: (f) => { f.fail.set("articles.words.add.v1", new Error("The disk is full.")); } });
  row(LEDGER(0)).focus();
  await key("f");
  await press("Council");
  expect(there(LEDGER(0))).toBe(true);
  expect(toast()).toContain("The disk is full.");
});

it("words of a site and of a person are only ever text", async () => {
  const bad = '<img src=x onerror="window.bad=1">';
  await start({ change: (s) => { s.posts = s.posts.map((p) => (p.id === "ledger-0" ? { ...p, topics: [`${bad} label`] } : p)); words(["watched", `${bad} ferry`], ["left", "umbrellas"])(s); } });
  row(LEDGER(0)).focus();
  await key("f");
  expect(button(`${bad} label`)).toBeTruthy();
  await press("Cancel");
  host.now.go({ words: true });
  await settle();
  expect(text()).toContain(`${bad} ferry`);
  expect(document.querySelector('img[src="x"]')).toBeNull();
});
