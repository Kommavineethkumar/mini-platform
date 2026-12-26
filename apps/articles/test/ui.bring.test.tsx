// @vitest-environment happy-dom
// Bringing sites from another reader's file, and taking them along: what is shown first, what is followed, what is passed over.
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { BROUGHT } from "../lab/lists";
import { readSiteList } from "../src/core/siteList";
import { LIMITS, type Site } from "../src/core/types";
import { all, button, calls, host, must, press, settle, start, stop } from "./ui.setup";
afterEach(() => { stop(); vi.restoreAllMocks(); });

const text = () => document.body.textContent ?? "";
const dialog = () => must(document.querySelector<HTMLElement>('[role="dialog"]'), "the dialog");
const followed = () => calls("articles.site.follow.v1") as { feed: string; quiet?: boolean }[];
const paste = async (words: string) => {
  const box = must(document.querySelector("textarea"));
  await act(async () => { box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Show the sites");
};
const open = async () => { await press("More"); await press("Bring sites from another reader"); };
const list = (n: number, from = 0) => `<opml><body>${Array.from({ length: n }, (_, i) => `<outline text="Site ${i + from}" xmlUrl="https://s${i + from}.example/f"/>`).join("")}</body></opml>`;
const boxes = () => all('[role="dialog"] input[type="checkbox"]') as HTMLInputElement[];
const many = (n: number): Site[] => Array.from({ length: n }, (_, i) => ({ id: `old${i}`, title: `Old ${i}`, home: `https://old${i}.example/`, feed: `https://old${i}.example/f`, addedAt: 1 }));

it("shows what is in the file before anything is followed, and what is followed already", async () => {
  await start();
  await open();
  await paste(BROUGHT);
  expect(followed()).toEqual([]);
  expect(dialog().textContent).toContain("10 sites in this file");
  expect(dialog().textContent).toContain("You follow 1 of them already. 1 more has no web address, so it is left out.");
  expect(boxes()).toHaveLength(9);
  expect(boxes().every((b) => b.checked)).toBe(true);
  expect(must(document.querySelector(".bring-here")).textContent).toBe("Small RepairsYou follow this site already");
  expect(document.activeElement).toBe(document.querySelector(".bring-found"));
  await act(async () => boxes()[0]?.click());
  expect(button("Follow 8 sites")).toBeTruthy();
  await press("Untick all");
  expect(all('[role="dialog"] button').find((b) => b.textContent === "Follow sites")?.hasAttribute("disabled")).toBe(true);
  await press("Tick all");
  expect(button("Follow 9 sites")).toBeTruthy();
});

it("follows them quietly, passes over the ones that do not answer, says why, and takes it all back", async () => {
  await start();
  const before = host.now.data.sites.length;
  await open(); await paste(BROUGHT); await press("Follow 9 sites");
  await settle(60);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(followed()).toHaveLength(9);
  expect(followed().every((c) => c.quiet === true)).toBe(true);
  expect(followed()[0]).toEqual({ feed: "https://fernandink.example/feed.xml", title: "Fern & Ink", home: "https://fernandink.example/", quiet: true });
  expect(document.querySelector(".bring-end .mini-banner-body")?.textContent).toBe("You follow 7 more sites now. Their folders are topics now. 2 could not be followed.");
  expect(all('[data-row^="site:"]')).toHaveLength(before + 7);
  await press("See why");
  expect(dialog().textContent).toContain("2 sites could not be followed");
  expect(all(".bring-missed").map((l) => l.textContent)).toEqual(["The Old Mill Diaryoldmill.example · Didn't answer", "Night Ferry, a journal of crossings nobody else wrote down, in many partsnightferry.example · The address no longer has posts"]);
  await press("Try them again");
  await settle(20);
  expect(followed()).toHaveLength(11);
  // What was brought before the second try is still part of the same Undo.
  await press("Undo");
  await settle(20);
  expect(calls("articles.site.unfollow.v1")).toHaveLength(7);
  expect(all('[data-row^="site:"]')).toHaveLength(before);
  expect(text()).toContain("You no longer follow the 7 sites you brought.");
  expect(document.querySelector(".bring-end")).toBeNull();
});

it("says the limit plainly and never ticks more than there is room for", async () => {
  await start({ change: (s) => { s.sites = many(LIMITS.sites - 3); } });
  await open(); await paste(list(5));
  expect(dialog().textContent).toContain("Articles can keep 200 sites, and there is room for 3 more. The first 3 are ticked. Untick some to choose others.");
  expect(boxes().map((b) => [b.checked, b.disabled])).toEqual([[true, false], [true, false], [true, false], [false, true], [false, true]]);
  await act(async () => boxes()[0]?.click());
  expect(boxes()[4]?.disabled).toBe(false);
  stop();
  await start({ change: (s) => { s.sites = many(LIMITS.sites); } });
  await open(); await paste(list(2));
  expect(dialog().textContent).toContain("You follow 200 sites, which is the most Articles can keep. Unfollow some first.");
  expect(boxes().every((b) => b.disabled && !b.checked)).toBe(true);
  expect(must(all('[role="dialog"] button.primary')[0]).hasAttribute("disabled")).toBe(true);
});

it("has nothing to press when all of them are followed", async () => {
  await start({ change: (s) => { s.sites = many(4); } });
  await open(); await paste(`<opml><outline xmlUrl="http://www.old1.example/f/"/><outline xmlUrl="https://old2.example/f"/></opml>`);
  expect(dialog().textContent).toContain("You follow all 2 sites in this file already");
  expect(all('[role="dialog"] button.primary')).toHaveLength(0);
});

it("stops when asked, and keeps what it had", async () => {
  await start();
  await open(); await paste(list(30));
  let asked = 0;
  const call = host.now.mini.call;
  host.now.mini.call = async (a, i) => { if (a === "articles.site.follow.v1" && ++asked === 4) queueMicrotask(() => button("Stop").click()); await new Promise((r) => setTimeout(r, 2)); return call(a, i); };
  await press("Follow 30 sites");
  await settle(120);
  expect(followed().length).toBeLessThan(10);
  expect(document.querySelector(".bring-end")?.textContent).toMatch(/You follow \d more sites now\. You stopped before the last 2\d\./);
});

it("asks no more sites when it is Mini that says no", async () => {
  await start();
  host.now.fail.set("articles.site.follow.v1", Object.assign(new Error("Articles may not use the web."), { code: "capability_not_granted" }));
  await open(); await paste(list(20)); await press("Follow 20 sites");
  await settle(30);
  expect(followed().length).toBeLessThanOrEqual(3);
  expect(document.querySelector(".bring-end")?.textContent).toContain("None of the 20 sites could be followed.");
});

it("reads a file that is chosen or dropped, and says in words when it is no list", async () => {
  await start({ change: (s) => { s.sites = []; s.posts = []; s.saved = []; } });
  await press("Bring sites from another reader");
  const drop = async (...files: File[]) => {
    const e = new Event("drop", { bubbles: true, cancelable: true });
    Object.assign(e, { dataTransfer: { types: ["Files"], files } });
    await act(async () => { window.dispatchEvent(e); });
    await settle(5);
    return e;
  };
  expect((await drop(new File(["hello"], "x.txt"))).defaultPrevented).toBe(true);
  expect(must(document.querySelector('[role="dialog"] [role="alert"]')).textContent).toContain("This is not a list of sites.");
  await drop(new File([BROUGHT], "a.opml"), new File([BROUGHT], "b.opml"));
  expect(dialog().textContent).toContain("Choose one file at a time.");
  const input = must(document.querySelector<HTMLInputElement>('input[type="file"]'));
  Object.defineProperty(input, "files", { configurable: true, value: [new File([BROUGHT], "my.opml")] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle(5);
  await press("Follow 10 sites");
  await settle(60);
  // From the first visit straight to the sites that came.
  expect(all('[data-row^="site:"]')).toHaveLength(8);
  expect(text()).not.toContain("A quiet place to read");
});

it("opens from a link into the app, and uses no word of the trade on its buttons", async () => {
  await start({ params: { bring: true } });
  expect(dialog().textContent).toContain("Your other reader can save the sites you follow as a file.");
  for (const b of all('[role="dialog"] button, [role="dialog"] h2')) expect(b.textContent).not.toMatch(/OPML|RSS|\bfeed|import/i);
});

it("takes the sites along in a file that comes back in", async () => {
  await start();
  let saved: Blob | undefined, name = "";
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { saved = b as Blob; return "blob:x"; });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { name = this.download; });
  await press("More"); await press("Take your sites with you");
  expect(name).toBe("my-sites.opml");
  const back = readSiteList(await must(saved).text());
  if ("problem" in back) throw new Error(back.problem);
  expect(back.sites.map((s) => [s.title, s.feed]).sort()).toEqual(host.now.data.sites.map((s) => [s.title, s.feed]).sort());
  expect(text()).toContain("Saved 6 sites as my-sites.opml.");
  stop();
  await start({ change: (s) => { s.sites = []; } });
  await press("More");
  expect(all('[role="menuitem"]').some((m) => m.textContent === "Take your sites with you")).toBe(false);
});

it("puts the keyboard in the box when its text is to be pasted", async () => {
  await start();
  await open();
  await press("Paste its text instead");
  await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(undefined))); });
  expect(document.activeElement?.getAttribute("aria-label")).toBe("The text of the file");
});
