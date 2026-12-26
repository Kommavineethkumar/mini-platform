// @vitest-environment happy-dom
// A past check-in's More menu: a copy, "Send to…" with the way back, and that way back opening it here again.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const m = vi.hoisted(() => ({ send: vi.fn(async (_: unknown) => ({ ok: true })) }));
vi.mock("@mini/sdk", () => ({ mini: { intents: { send: m.send } } }));
import { EntryMore, checkinShare } from "../src/EntryMore";
import type { Update } from "../src/core";

const at = Date.UTC(2026, 11, 22, 12), now = Date.UTC(2026, 11, 24, 12);
const u = { id: "c1", body: "## Completed\n- Shipped login\n\n## Up next\nNone\n\n## Blockers\nNone", health: "on_track", createdAt: at } as Update;
const host = document.createElement("div"); document.body.append(host);
const said = vi.fn();
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); };
const more = () => host.querySelector('[aria-label="More for this check-in"]');
const row = (words: string) => [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === words);
beforeEach(async () => { vi.clearAllMocks(); await act(async () => { render(<EntryMore u={u} onNotice={said} />, host); }); });
afterEach(() => render(null, host));

it("sends the check-in as it reads, with the way back and nothing else", async () => {
  await press(more()); await press(row("Send to…"));
  expect(m.send).toHaveBeenCalledExactlyOnceWith({ intent: "share.text", choose: true, data: checkinShare(u, Date.now()) });
  expect(row("Send to…")).toBeUndefined();
  expect(document.activeElement).toBe(more());
  const share = checkinShare({ ...u, health: "at_risk", author: { id: "usr_9", name: "Asha" } } as Update, now);
  expect(share.title).toMatch(/^Check-in by Asha, /);
  expect(checkinShare({ ...u, author: { name: "You" } } as Update, now).title).toMatch(/^Check-in, /);
  expect(share.title).not.toContain("2026");
  expect(checkinShare(u, Date.UTC(2027, 5, 1)).title).toContain("2026");
  expect(share.text).toBe(`At risk\n\n${u.body}`);
  expect(share.back).toEqual({ view: "main", params: { update: "c1" } });
  expect(JSON.stringify(share)).not.toContain("usr_9");
});

it("says so when nothing could take it, and when it was copied", async () => {
  m.send.mockRejectedValueOnce(new Error("No app takes text here."));
  await press(more()); await press(row("Send to…"));
  expect(said).toHaveBeenLastCalledWith("This check-in was not sent. No app takes text here.");
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  await press(more()); await press(row("Copy as text"));
  expect(writeText).toHaveBeenCalledWith("Completed\n- Shipped login");
  expect(said).toHaveBeenLastCalledWith("Check-in copied.");
});
