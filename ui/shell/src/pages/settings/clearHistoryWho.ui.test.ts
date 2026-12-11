// @vitest-environment happy-dom
// SET-23, Delete browsing data: only what the host's clear op supports is offered (whose visits, a time range for everyone's),
// the Kinds row says what it covers, and the result line comes from the op's own count.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { ClearHistory } from "./Privacy";
import { CLEAR_NOT_COVERED, clearBody, clearQuestion, clearedLine } from "./privacyModel";

let root: HTMLElement;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const button = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === t);
const click = async (b: HTMLElement | undefined) => { await act(async () => { must(b).click(); }); await settle(); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("clear helpers", () => {
  it("sends agentOnly for the agent's visits (no range) and since for a range", () => {
    expect(clearBody("hour", "agent", 10_000_000)).toEqual({ agentOnly: true });
    expect(clearBody("hour", "everyone", 10_000_000)).toEqual({ since: 10_000_000 - 3_600_000 });
    expect(clearBody("all", "everyone", 1)).toEqual({});
    expect(clearQuestion("all", "everyone")).toBe("Delete all browsing history?");
    expect(clearQuestion("day", "agent")).toBe("Delete all of the agent's browsing history?");
  });
  it("words the result from the count", () => {
    expect(clearedLine(1)).toBe("Cleared 1 visit.");
    expect(clearedLine(1284)).toBe("Cleared 1,284 visits.");
    expect(clearedLine(0)).toBe("Nothing to delete: no visits matched.");
  });
});

it("offers no cookie or site data kind, and says why in the Kinds row's help", async () => {
  act(() => render(h(ClearHistory, {}), root));
  expect(root.querySelector('[data-setting="delete-history-kinds"]')?.textContent).toContain("Browsing history");
  expect([...root.querySelectorAll("input[type=checkbox]")]).toHaveLength(0);
  await click(root.querySelector<HTMLElement>('[data-setting="delete-history-kinds"] .set-help-btn') ?? undefined);
  expect(root.textContent).toContain(CLEAR_NOT_COVERED);
});

it("deletes only the agent's visits, hides the range for it, and shows the op's count", async () => {
  const clear = vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 1284 });
  act(() => render(h(ClearHistory, {}), root));
  await click(button("Only the agent's")[0]);
  expect(root.querySelector('[data-setting="delete-history-range"]')).toBeNull();
  await click(button("Delete history")[0]);
  expect(document.body.textContent).toContain("Delete all of the agent's browsing history?");
  await click(button("Delete history").at(-1));
  expect(clear).toHaveBeenCalledWith({ agentOnly: true });
  expect(root.querySelector("[data-cleared]")?.textContent).toBe("Cleared 1,284 visits.");
});
