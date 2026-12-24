// A page's highlights to a live session in Creative: exactly what goes, and nothing from a private page (docs/design/cross-app-flow.md).
import { beforeEach, expect, it, vi } from "vitest";

const openView = vi.fn(), request = vi.fn(), quietToast = vi.fn();
vi.mock("./mini", () => ({ mini: { ui: { openView }, request } }));
vi.mock("./live", () => ({ quietToast }));
const { highlightsToSession, sessionSend } = await import("./highlightsSession");

const kept = (text: string) => ({ id: "h1", color: "yellow", found: true, note: "MY-THOUGHT", parts: [{ block: 0, start: 0, end: text.length, text }] });
const PAGE = { url: "https://user:pw@example.com/post?id=7&utm_source=x#part", title: "A post" };

beforeEach(() => { vi.resetAllMocks(); request.mockResolvedValue([{ id: "dev.mini.creative", enabled: true }]); });

it("hands nothing of a private page to another app, and asks for nothing", async () => {
  const page = { url: "https://private.example/PRIVATE-URL-MARKER", title: "PRIVATE-TITLE-MARKER", private: true };
  expect(sessionSend(page, [kept("PRIVATE-TEXT-MARKER")])).toBeNull();
  expect(await highlightsToSession(page, [kept("PRIVATE-TEXT-MARKER")])).toBe(false);
  expect(openView).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  expect(quietToast.mock.calls).toEqual([["Private pages are not shared with other apps."]]);
});

it("carries exactly each passage with its page, and none of the thoughts beside them", async () => {
  const page = { url: "https://example.com/post?id=7&utm_source=x#part", title: "A post" };
  expect(await highlightsToSession(page, [kept("First words"), kept("Second words")])).toBe(true);
  const card = (text: string) => ({ text, from: { kind: "page", url: "https://example.com/post?id=7", title: "A post", quote: text } });
  expect(openView.mock.calls).toEqual([[{ app: "dev.mini.creative", view: "main", params: { handoff: {
    v: 1, id: expect.stringMatching(/^[a-z0-9]{16}$/), at: expect.any(Number), from: "browser", title: "A post", cards: [card("First words"), card("Second words")],
  } } }]]);
  expect(JSON.stringify(openView.mock.calls)).not.toContain("MY-THOUGHT");
  expect(quietToast).not.toHaveBeenCalled();
});

it("leaves the query out of an address that looks like it holds a key, and an address off the web altogether", () => {
  expect(sessionSend(PAGE, [kept("x")])?.cards[0]?.from).toEqual({ kind: "page", url: "https://example.com/post", title: "A post", quote: "x" });
  expect(sessionSend({ url: "file:///home/me/a.html", title: "Mine" }, [kept("x")])?.cards).toEqual([{ text: "x" }]);
});

it("sends the first 40 and says how many there were, and says why when Creative is not here", async () => {
  await highlightsToSession(PAGE, Array.from({ length: 63 }, (_, i) => kept(`Passage ${i}`)));
  expect(openView.mock.calls[0]?.[0].params.handoff.cards).toHaveLength(40);
  request.mockResolvedValue([]);
  expect(await highlightsToSession(PAGE, [kept("x")])).toBe(false);
  expect(openView).toHaveBeenCalledTimes(1);
  expect(quietToast.mock.calls).toEqual([["The first 40 of 63 went to Creative."], ["Creative is not installed here. Install it from the Library, then try again."]]);
});
