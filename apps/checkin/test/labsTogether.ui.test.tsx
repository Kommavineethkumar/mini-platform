// @vitest-environment happy-dom
// Every one of Check-ins' labs on at once: the lists stay short enough for the form and the check-ins to be found.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { body, click, local, mount, post, reset, root, saveLocal, send, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";

const ALL = Object.fromEntries(manifest.settings.map(s => [s.key, true]));
const NOW = local(2026, 12, 17, 9), lines = (word: string, n: number) => Array.from({ length: n }, (_, i) => `- ${word} ${i + 1}`).join("\n");
const mine = { id: "me1", name: "Sam" }, other = { id: "u2", name: "Sam" };
const rows = (sel: string) => root.querySelectorAll(sel).length;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("keeps two people of one name apart in every part, and the lists short", async () => {
  Object.assign(state, { context: SHARED, people: [mine, other], updates: [
    post("b", local(2026, 12, 16), body("- Theirs", lines("Their step", 2), lines("Their blocker", 3)), other),
    post("a", local(2026, 12, 9), body("- Mine", lines("My step", 5), "- My blocker"), mine),
  ] });
  await mount(App, ALL);
  expect(rows(".leftoff-row")).toBe(3);
  expect(root.querySelector(".leftoff-row")?.textContent).toContain("My step 1");
  expect(rows(".standing-row")).toBe(1);
  expect(root.querySelector(".standing-row")?.textContent).toContain("My blocker");
  expect(root.querySelector(".who-line")?.textContent).toBe("1 of 2 this week. Not yet: Sam");
  await click("Show 3 more");
  expect(rows(".leftoff-row")).toBe(6);
  expect(root.querySelector(".lab-card")?.textContent).not.toContain("Their");
});

it("gives the blockers their room back once no other card is on the page", async () => {
  saveLocal([post("a", local(2026, 12, 9), body("", "", lines("Blocker", 5)))]);
  await mount(App, ALL);
  expect(rows(".standing-row")).toBe(1);
  await send("settings", { ...ALL, labsLeftOff: false });
  expect(rows(".standing-row")).toBe(3);
});

it("lets the weeks wrap when text is larger, so their words never overlap", () => {
  const rule = /\.weeks \{[^}]*\}/.exec(readFileSync("src/styles.css", "utf8"))?.[0];
  expect(rule).toContain("auto-fit");
  expect(rule).toContain("var(--text-scale)");
});
