// @vitest-environment happy-dom
// SET-23, Delete browsing data: only what the host's clear op supports is offered (whose visits, a time range for everyone's),
// the Kinds row says what it covers, and the result line comes from the op's own count.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { ClearHistory } from "./Privacy";
import { searchSettings } from "./search";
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
  it("words the result with the number of site stores whose agent storage went (a site kept in two workspaces counts twice)", () => {
    expect(clearedLine(3, 2)).toBe("Cleared 3 visits and agent storage (2 site stores).");
    expect(clearedLine(1, 1)).toBe("Cleared 1 visit and agent storage (1 site store).");
    expect(clearedLine(0, 4)).toBe("Cleared agent storage (4 site stores). No visits to delete.");
    expect(clearedLine(5, 0)).toBe("Cleared 5 visits. No agent storage to delete.");
    expect(clearedLine(0, 0)).toBe("Nothing to delete: no visits matched and no agent storage was kept.");
  });
  it("is found by Settings search, by what it is called and by what it does, and opens its own row", () => {
    const privacy = [{ value: "privacy", label: "Privacy and data", icon: "lock" }];
    expect(searchSettings(privacy, "agent storage")[0]).toMatchObject({ value: "privacy", row: "delete-history-agent-storage" });
    expect(searchSettings(privacy, "delete agent storage")[0]).toMatchObject({ value: "privacy", row: "delete-history-agent-storage" });
  });
  it("uses plain words: no codename, id or key in the row", () => {
    const words = `${CLEAR_AGENT_STORAGE.title} ${CLEAR_AGENT_STORAGE.sub} ${CLEAR_AGENT_STORAGE.label}`;
    expect(words).not.toMatch(/browser\.agentStorage|kv|namespace|\bid\b/i);
  });
});

it("offers no cookie or site data kind, and says why in the Kinds row's help", async () => {
  act(() => render(h(ClearHistory, {}), root));
  expect(root.querySelector('[data-setting="delete-history-kinds"]')?.textContent).toContain("Browsing history");
  // The one box is agent storage, which the host does delete; nothing about cookies or site data is offered.
  const boxes = [...root.querySelectorAll("input[type=checkbox]")];
  expect(boxes).toHaveLength(1);
  expect(boxes[0]?.closest("label")?.textContent).toBe(CLEAR_AGENT_STORAGE.label);
  await click(root.querySelector<HTMLElement>('[data-setting="delete-history-kinds"] .set-help-btn') ?? undefined);
  expect(root.textContent).toContain(CLEAR_NOT_COVERED);
});

it("deletes only the agent's visits, hides the range for it, and shows the op's count", async () => {
  const clear = vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 1284 });
  act(() => render(h(ClearHistory, {}), root));
  const more = root.querySelector<HTMLDetailsElement>('details[data-more="clear-more"]');
  expect(more?.open).toBe(false);
  expect(root.querySelector('[data-setting="delete-history"]')?.textContent).toContain("Deletes your visits and the agent's.");
  await click(button("Only the agent's")[0]);
  // A choice that is not the default keeps its fold open, and the row with the button says what would go.
  expect(more?.open).toBe(true);
  expect(root.querySelector('[data-setting="delete-history"]')?.textContent).toContain("Deletes only the agent's visits, from any time.");
  expect(root.querySelector('[data-setting="delete-history-range"]')).toBeNull();
  await click(button("Delete history")[0]);
  expect(document.body.textContent).toContain("Delete all of the agent's browsing history?");
  await click(button("Delete history").at(-1));
  expect(clear).toHaveBeenCalledWith({ agentOnly: true });
  expect(root.querySelector("[data-cleared]")?.textContent).toBe("Cleared 1,284 visits.");
});

describe("agent storage in Delete browsing data", () => {
  const box = () => root.querySelector<HTMLInputElement>('[data-setting="delete-history-agent-storage"] input[type=checkbox]');
  const tick = async () => { await act(async () => { must(box()).click(); }); await settle(); };

  it("is not ticked until the person ticks it, and deleting without it sends nothing about agent storage", async () => {
    const clear = vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 2 });
    act(() => render(h(ClearHistory, {}), root));
    expect(must(box()).checked).toBe(false);
    await click(button("Delete history")[0]);
    expect(document.body.textContent).toContain("Delete all browsing history?");
    expect(document.body.textContent).not.toContain("agent storage?");
    await click(button("Delete history").at(-1));
    expect(clear).toHaveBeenCalledWith({});
    expect(root.querySelector("[data-cleared]")?.textContent).toBe("Cleared 2 visits.");
  });

  it("when ticked, names it in the confirmation, asks the host for it, and reports the site stores it cleared", async () => {
    const clear = vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 3, agentStorage: 2 });
    act(() => render(h(ClearHistory, {}), root));
    await tick();
    expect(must(box()).checked).toBe(true);
    await click(button("Delete history")[0]);
    expect(document.body.textContent).toContain("Delete all browsing history and agent storage?");
    expect(document.body.textContent).toContain("everything agents saved for web sites");
    await click(button("Delete history").at(-1));
    expect(clear).toHaveBeenCalledWith({ agentStorage: true });
    expect(root.querySelector("[data-cleared]")?.textContent).toBe("Cleared 3 visits and agent storage (2 site stores).");
  });

  it("says so when it asked for agent storage to go and the answer does not say what happened", async () => {
    vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 3 });
    act(() => render(h(ClearHistory, {}), root));
    await tick();
    await click(button("Delete history")[0]);
    await click(button("Delete history").at(-1));
    expect(root.querySelector("[data-cleared]")?.textContent).toBe("Cleared 3 visits. Agent storage was not deleted.");
  });

  it("does not keep a tick the person cannot see: narrowing the range and widening again starts unticked", async () => {
    const clear = vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 1, agentStorage: 0 });
    act(() => render(h(ClearHistory, {}), root));
    await tick();
    await click(button("Last hour")[0]);
    expect(box()).toBeNull();
    await click(button("All time")[0]);
    expect(must(box()).checked).toBe(false);
    await click(button("Delete history")[0]);
    await click(button("Delete history").at(-1));
    expect(clear).toHaveBeenCalledWith({});
  });

  it("is not offered for a time range or for only the agent's visits, which the host would refuse", async () => {
    act(() => render(h(ClearHistory, {}), root));
    expect(box()).not.toBeNull();
    await click(button("Last day")[0]);
    expect(box()).toBeNull();
    await click(button("All time")[0]);
    expect(box()).not.toBeNull();
    await click(button("Only the agent's")[0]);
    expect(box()).toBeNull();
    await click(button("Mine and the agent's")[0]);
    expect(box()).not.toBeNull();
  });

  it("is not sent after the person ticks it and then narrows to a range", async () => {
    const clear = vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 1 });
    act(() => render(h(ClearHistory, {}), root));
    await tick();
    await click(button("Last hour")[0]);
    await click(button("Delete history")[0]);
    expect(document.body.textContent).toContain("Delete browsing history from the last hour?");
    await click(button("Delete history").at(-1));
    expect(clear).toHaveBeenCalledTimes(1);
    expect(clear.mock.calls[0]?.[0]).not.toHaveProperty("agentStorage");
    expect(clear.mock.calls[0]?.[0]).toHaveProperty("since");
  });
});
