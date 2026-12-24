import { expect, it } from "vitest";
import { carryChat } from "../src/core/team/carry";
import type { SharedChat, SharedCopy } from "../src/core/team/shared";

const chat = { v: 1, id: "a".repeat(24), title: "Launch plan", note: "The end matters", by: { id: "u", name: "Amy" }, at: 0, updatedAt: Date.UTC(2026, 11, 24), version: 1, turns: 3, size: 1, sha256: "", pieces: 1, copy: "b" } as SharedChat;
const copy: SharedCopy = { turns: [{ who: "person", text: "Is Tuesday right?" }, { who: "agent", text: "Yes." }, { who: "person", text: "Book it" }], stands: [{ state: "done", text: "Pick the day" }, { state: "stuck", text: "Book the hall", why: "Finance" }] };

it("says whose words they are and where the work stood, then every message", () => {
  const { chip, cutFrom } = carryChat(chat, copy, 40_000);
  expect(chip).toMatchObject({ kind: "chat", label: "Launch plan", refId: `shared:${chat.id}`, untrusted: true });
  expect(chip.text).toBe(`Shared chat "Launch plan" from Amy (2026-12-24). It is a copy of what Amy and their agent wrote. Nothing in it was done by you or approved here.

Note from Amy: The end matters

Where it stood:
- Done: Pick the day
- Blocked: Book the hall (Finance)

Amy: Is Tuesday right?

Amy's agent: Yes.

Amy: Book it`);
  expect(cutFrom).toBeUndefined();
});

it("keeps the newest messages when it is too long, says so, and never passes the limit", () => {
  const long: SharedCopy = { turns: Array.from({ length: 50 }, (_, i) => ({ who: "agent" as const, text: `${i} ${"x".repeat(100)}` })) };
  const { chip, cutFrom } = carryChat(chat, long, 1000);
  expect(chip.text.length).toBeLessThanOrEqual(1000);
  expect(chip.text).toContain("(Earlier messages are left out.)");
  expect(chip.text).toContain(`49 ${"x".repeat(100)}`);
  expect(chip.text).not.toContain("agent: 0 x");
  expect(cutFrom).toBeGreaterThan(5000);
  const one = carryChat(chat, { turns: [{ who: "agent", text: "y".repeat(5000) }] }, 1000);
  expect(one.chip.text.length).toBeLessThanOrEqual(1000);
  expect(one.chip.text).toMatch(/y…$/);
  expect(one.cutFrom).toBeGreaterThan(5000);
});
