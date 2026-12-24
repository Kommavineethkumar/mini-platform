import { afterEach, expect, it, vi } from "vitest";
import { openLinksLab } from "@mini/kit";
import { readEventAt } from "../src/openAt";
import { withWayBack } from "../src/openTogether";
import type { OpenedLinks } from "../src/openLinks";

const URLS = ["https://a.example/one?x=1#top", "https://b.example/"], AT = { eventId: "ev_1", day: "2026-12-28" };
const DONE: OpenedLinks = { opened: 2, failed: 0, grouped: 2, stale: false };
const setup = () => {
  const usual = vi.fn(async () => DONE), send = vi.fn(async () => ({ ok: true, handler: "dev.mini.browser/view:main" }));
  return { usual, send, open: withWayBack(usual, AT, { intents: { send } as never }) };
};
afterEach(() => openLinksLab.set(false));

it("with the lab off opens them as it always has", async () => {
  const f = setup(), current = () => true;
  expect(await f.open(URLS, "Design review", current)).toBe(DONE);
  expect(f.usual).toHaveBeenCalledExactlyOnceWith(URLS, "Design review", current);
  expect(f.send).not.toHaveBeenCalled();
});

it("with it on hands them over with the event's day, and leaves the words to the Browser", async () => {
  openLinksLab.set(true);
  const f = setup();
  expect(await f.open(URLS, "Design review", () => true)).toEqual({ opened: 0, failed: 0, grouped: 0, stale: true });
  expect(f.usual).not.toHaveBeenCalled();
  expect(f.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.links", data: { title: "Design review", links: URLS.map((url) => ({ url })), back: { view: "main", params: AT } } });
  // What it sends is what Schedule opens an event from.
  expect(readEventAt(AT)).toEqual(AT);
});

it("keeps the usual way for one link, and lets a hand-off that fails be said by the dialog", async () => {
  openLinksLab.set(true);
  const f = setup();
  await f.open(URLS.slice(0, 1), "Design review", () => true);
  expect(f.usual).toHaveBeenCalledOnce();
  f.send.mockRejectedValueOnce(new Error("timeout"));
  await expect(f.open(URLS, "Design review", () => true)).rejects.toThrow("timeout");
});
