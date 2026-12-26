// @vitest-environment happy-dom
// The end of a session with two people in it, each with their own Mini and one Portal between them (tools/e2e/two-people.ts):
// both start the next one at the same moment, and are in one session after it.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { RULES_ID, type Item, type SessionInfo } from "../src/model";
import { START_NEXT } from "../src/nextSession";

const APP = "dev.mini.creative";
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });

/** The app's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(App, {}), root); });
  leave.push(async () => { await act(async () => { render(null, root); }); root.remove(); });
  const find = async (what: string, look: () => HTMLElement | null | undefined) => until(what, look).catch((e) => { throw new Error(`${e.message}\n${root.textContent}`); });
  const press = async (what: string, look: () => HTMLElement | null | undefined) => { const b = await find(what, look); await act(async () => { b.click(); }); };
  return {
    root, act, find,
    open: (session: string) => press(session, () => root.querySelector<HTMLElement>(`[data-session="${session}"] .session-open`)),
    /** A row of What next, which is a menu beside the page: this page's is the last one opened. */
    next: async (row: string) => {
      await press("What next", () => [...root.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim() === "What next"));
      return find(row, () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter((e) => e.textContent?.trim() === row).at(-1));
    },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("two people who start the next session at the same moment are in one", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP], project: "Launch" });
  leave.push(() => t.end());
  const asha = t.of("Asha"), a = await asha.mini(APP), b = await t.of("Ben").mini(APP), by = { id: asha.id, name: "Asha" }, at = Date.now() - 60_000;
  const list = await a.collab.room<SessionInfo>("sessions");
  await list.update("weekly", { title: "Weekly sync", kind: "meeting", by, at });
  const old = await a.collab.room<Item, unknown>("s.weekly");
  await old.update(RULES_ID, { t: "rules", votes: 3, hidden: false, by, at });
  await old.arrange({ "mini.live": { v: 1, title: "Weekly sync", kind: "meeting", host: by, startedAt: at, endedAt: Date.now() - 1000, timer: null, spotlight: null } });

  const pa = await pageOf(a), pb = await pageOf(b);
  await pa.open("weekly"); await pb.open("weekly");
  const ra = await pa.next(START_NEXT), rb = await pb.next(START_NEXT);
  expect(ra).not.toBe(rb);
  await Promise.all([pa.act(async () => { ra.click(); }), pb.act(async () => { rb.click(); })]);
  const listed = () => list.entries().filter((e) => e.id !== "weekly");
  await until("the next session", () => listed().length);
  await new Promise((r) => setTimeout(r, 3000));
  expect(listed()).toHaveLength(1);
  const [made] = listed();
  // Both are in it: what one writes there, the other reads.
  const room = await a.collab.room<Item>(`s.${made?.id}`);
  expect(room.get(RULES_ID)?.value).toMatchObject({ votes: 3 });
  await room.update("k1", { t: "card", text: "Book the venue", lane: "actions", by, at: Date.now() });
  for (const p of [pa, pb]) await p.find("the card", () => (p.root.textContent?.includes("Book the venue") ? p.root : null));
}, 90_000);
