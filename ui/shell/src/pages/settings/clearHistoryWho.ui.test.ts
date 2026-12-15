// @vitest-environment happy-dom
// SET-23, Delete browsing data: only what the host's clear op supports is offered (whose visits, a time range for everyone's),
// the Kinds row says what it covers, and the result line comes from the op's own count.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { ClearHistory } from "./Privacy";
import { CLEAR_AGENT_STORAGE, CLEAR_NOT_COVERED, agentStorageOffered, clearBody, clearQuestion, clearWarning, clearedLine } from "./privacyModel";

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
  it("offers agent storage only where the host takes it: everyone's visits, all time", () => {
    // crates/mini-host/src/dataapi.rs refuses agentStorage together with since or agentOnly, so those are never offered it.
    expect(agentStorageOffered("all", "everyone")).toBe(true);
    for (const range of ["hour", "day", "week"] as const) expect(agentStorageOffered(range, "everyone")).toBe(false);
    for (const range of ["hour", "day", "week", "all"] as const) expect(agentStorageOffered(range, "agent")).toBe(false);
  });
  it("sends agentStorage only when it is asked for and offered, and never with since or agentOnly", () => {
    expect(clearBody("all", "everyone", 1, true)).toEqual({ agentStorage: true });
    expect(clearBody("all", "everyone", 1, false)).toEqual({});
    expect(clearBody("all", "everyone", 1)).toEqual({});
    expect(clearBody("day", "everyone", 100_000_000, true)).toEqual({ since: 100_000_000 - 86_400_000 });
    expect(clearBody("all", "agent", 1, true)).toEqual({ agentOnly: true });
  });
  it("says in the question and the warning that agent storage goes too, only when it does", () => {
    expect(clearQuestion("all", "everyone", true)).toBe("Delete all browsing history and agent storage?");
    expect(clearQuestion("all", "everyone", false)).toBe("Delete all browsing history?");
    expect(clearQuestion("day", "everyone", true)).toBe("Delete browsing history from the last day?");
    expect(clearWarning("everyone", true)).toContain("everything agents saved for web sites");
    expect(clearWarning("everyone", false)).not.toContain("agents saved");
    expect(clearWarning("agent", true)).not.toContain("agents saved");
  });
  it("words the result with the number of web sites whose agent storage went", () => {
    expect(clearedLine(3, 2)).toBe("Cleared 3 visits and agent storage for 2 web sites.");
    expect(clearedLine(1, 1)).toBe("Cleared 1 visit and agent storage for 1 web site.");
    expect(clearedLine(0, 4)).toBe("Cleared agent storage for 4 web sites. No visits to delete.");
    expect(clearedLine(5, 0)).toBe("Cleared 5 visits. No agent storage to delete.");
    expect(clearedLine(0, 0)).toBe("Nothing to delete: no visits matched and no agent storage was kept.");
  });
  it("uses plain words: no codename, id or key in the row", () => {
    const words = `${CLEAR_AGENT_STORAGE.title} ${CLEAR_AGENT_STORAGE.sub} ${CLEAR_AGENT_STORAGE.label}`;
    expect(words).not.toMatch(/browser\.agentStorage|kv|namespace|\bid\b/i);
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
