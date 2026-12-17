// @vitest-environment happy-dom
// Release notes in the Library detail's versions list: only the catalogue's current version has any (the portal keeps no
// notes per version), so only that row shows them, and never twice when the "What is new" block for an update already does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppDetail } from "../library/AppDetail";
import { api } from "../../api/client";
import { contexts } from "../../state/store";
import type { RichEntry } from "../library/logic";

const entry = (o: Partial<RichEntry> = {}): RichEntry => ({
  packageId: "dev.acme.notes", version: "1.2.0", name: "Notes", publisher: "Acme", description: "Notes for the team", category: "productivity",
  scopeKind: "org", availability: "available", installed: false, updateAvailable: false, source: "portal:prt_1", ...o,
} as RichEntry);

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const show = (e: RichEntry, onClose = () => {}) => act(async () => {
  render(h(AppDetail, { entry: e, tree: undefined, onClose, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), root);
});

async function open(e: RichEntry) {
  vi.spyOn(api, "portal").mockImplementation((async () => [{ version: "1.2.0", createdAt: 1 }, { version: "1.1.0", createdAt: 0 }]) as typeof api.portal);
  await show(e);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const notes = () => [...document.body.querySelectorAll("[data-testid=version-notes]")];

it("distinguishes a failed Portal history read from the listed version", async () => {
  let refuse!: (error: Error) => void;
  let confirm!: (data: { versions: { version: string }[] }) => void;
  const previous = new Promise<never>((_, reject) => { refuse = reject; });
  const current = new Promise<{ versions: { version: string }[] }>((resolve) => { confirm = resolve; });
  const portal = vi.spyOn(api, "portal").mockReturnValueOnce(previous).mockReturnValueOnce(current);
  const unavailable = "Version history couldn’t be loaded. Showing the listed version only.";
  const releaseRow = () => [...(notes()[0]?.previousElementSibling?.children ?? [])].map((node) => node.textContent);

  await show(entry({ whatsNew: "First listing notes." }));
  expect(document.body.textContent).toContain("Loading…");
  expect(document.body.textContent).not.toContain(unavailable);
  await act(async () => { refuse(new Error("Synthetic temporary read failure")); });
  await vi.waitFor(() => expect(document.body.textContent).toContain(unavailable));
  expect(document.body.textContent).not.toContain("Synthetic temporary read failure");
  expect(releaseRow()).toEqual(["1.2.0", "listed"]);
  expect(notes()[0]?.textContent).toBe("First listing notes.");

  await show(entry({ source: "portal:prt_2", version: "2.0.0", whatsNew: "Second listing notes." }));
  expect(document.body.textContent).toContain("Loading…");
  expect(document.body.textContent).not.toContain(unavailable);
  expect(notes()).toHaveLength(0);
  await act(async () => { confirm({ versions: [{ version: "2.0.0" }, { version: "1.9.0" }] }); });
  await vi.waitFor(() => expect(releaseRow()).toEqual(["2.0.0", "latest"]));
  expect(document.body.textContent).toContain("1.9.0");
  expect(document.body.textContent).not.toContain(unavailable);
  expect(notes()[0]?.textContent).toBe("Second listing notes.");
  expect(portal.mock.calls).toEqual([
    ["prt_1", "GET", "/packages/dev.acme.notes/versions"],
    ["prt_2", "GET", "/packages/dev.acme.notes/versions"],
  ]);
});

const versionsPath = "/packages/dev.acme.notes/versions";
const retryHistory = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Retry version history");
const settledRetryHistory = async () => {
  await vi.waitFor(() => expect(document.body.textContent).toContain("Version history couldn’t be loaded"));
  return retryHistory();
};
const activeWorkspace = (workspace: "a" | "b") => {
  contexts.value = {
    local: [{ id: "local:fixture-a", name: "Fixture A" }, { id: "local:fixture-b", name: "Fixture B" }],
    accounts: [],
    active: { workspace: `local:fixture-${workspace}` },
  };
};
const deferredHistory = () => {
  let finish!: (value: { versions: { version: string }[] }) => void;
  const pending = new Promise<{ versions: { version: string }[] }>(resolve => { finish = resolve; });
  return { pending, finish };
};

it("retries only once in the same Library details sheet and retains the listed version and notes while checking", async () => {
  const next = deferredHistory();
  const recovered = { versions: [{ version: "1.2.0" }, { version: "1.1.3" }] };
  const portal = vi.spyOn(api, "portal").mockRejectedValueOnce(new Error("Fixture unavailable")).mockReturnValueOnce(next.pending);
  try {
    await show(entry({ whatsNew: "Still the listed notes." }));
    const action = await settledRetryHistory();
    expect(action).toBeDefined();
    await act(() => { action?.click(); action?.click(); });
    expect(portal.mock.calls).toEqual([["prt_1", "GET", versionsPath], ["prt_1", "GET", versionsPath]]);
    expect(document.body.querySelector('[role="status"]')?.textContent).toBe("Checking version history…");
    expect(notes()[0]?.textContent).toBe("Still the listed notes.");
    expect(notes()[0]?.previousElementSibling?.textContent).toContain("listed");
    await act(async () => { next.finish(recovered); await next.pending; });
    expect(notes()[0]?.previousElementSibling?.textContent).toContain("latest");
    expect(document.body.textContent).toContain("1.1.3");
    expect(document.body.textContent).not.toContain("Checking version history…");
    expect(retryHistory()).toBeUndefined();
    expect(portal).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => { next.finish(recovered); await next.pending; });
  }
});

it("ignores a held retry from the previous Library version-history source", async () => {
  const next = deferredHistory();
  const prior = contexts.peek();
  const originalHistory = { versions: [{ version: "1.2.0" }, { version: "1.1.3" }] };
  const portal = vi.spyOn(api, "portal").mockRejectedValueOnce(new Error("Source A unavailable"))
    .mockReturnValueOnce(next.pending).mockResolvedValueOnce({ versions: [{ version: "2.0.0" }, { version: "1.9.5" }] });
  try {
    activeWorkspace("a");
    await show(entry({ whatsNew: "A notes" }));
    const action = await settledRetryHistory();
    expect(action).toBeDefined();
    await act(() => action?.click());
    await act(() => activeWorkspace("b"));
    await show(entry({ source: "portal:prt_2", version: "2.0.0", whatsNew: "B notes" }));
    await vi.waitFor(() => expect(notes()[0]?.textContent).toBe("B notes"));
    await act(async () => { next.finish(originalHistory); await next.pending; action?.click(); });
    expect(notes()[0]?.textContent).toBe("B notes");
    expect(document.body.textContent).toContain("1.9.5");
    expect(document.body.textContent).not.toContain("1.1.3");
    expect(portal.mock.calls).toEqual([["prt_1", "GET", versionsPath], ["prt_1", "GET", versionsPath], ["prt_2", "GET", versionsPath]]);
  } finally {
    await act(async () => { next.finish(originalHistory); await next.pending; render(null, root); contexts.value = prior; });
  }
});

it("does not let an old Library history button retry after leaving and returning to the same context", async () => {
  const prior = contexts.peek();
  const portal = vi.spyOn(api, "portal").mockRejectedValue(new Error("Fixture unavailable"));
  try {
    activeWorkspace("a");
    await show(entry({ whatsNew: "Original notes" }));
    const old = await settledRetryHistory();
    expect(old).toBeDefined();
    await act(() => { activeWorkspace("b"); activeWorkspace("a"); old?.click(); });
    expect(portal.mock.calls).toEqual([["prt_1", "GET", versionsPath]]);
    expect(retryHistory()).toBeUndefined();
    expect(notes()[0]?.textContent).toBe("Original notes");
  } finally {
    await act(() => { render(null, root); contexts.value = prior; });
  }
});

it("retires a failed history button synchronously when its detail sheet is dismissed", async () => {
  const portal = vi.spyOn(api, "portal").mockRejectedValue(new Error("Fixture unavailable"));
  const close = vi.fn();
  await show(entry(), close);
  const old = await settledRetryHistory();
  const dismiss = document.body.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
  expect(old).toBeDefined();
  if (!dismiss) throw new Error("Missing detail close button");
  await act(() => { dismiss.click(); old?.click(); });
  expect(close).toHaveBeenCalledTimes(1);
  expect(portal.mock.calls).toEqual([["prt_1", "GET", versionsPath]]);
});

it("does not need Portal history to show the bundled version and its notes", async () => {
  const portal = vi.spyOn(api, "portal");
  await show(entry({ source: "local", whatsNew: "Bundled notes." }));
  await vi.waitFor(() => expect(notes()[0]?.textContent).toBe("Bundled notes."));
  expect(document.body.textContent).not.toContain("Version history couldn’t be loaded");
  expect(retryHistory()).toBeUndefined();
  expect(portal).not.toHaveBeenCalled();
});

it.each([
  { name: "newer release", result: { versions: [{ version: "1.3.0" }, { version: "1.2.0" }] }, allowed: true },
  { name: "newer blocked release", result: { versions: [{ version: "1.3.0", blockedAt: 1 }, { version: "1.2.0" }] }, allowed: true },
  { name: "listed release blocked", result: { versions: [{ version: "1.2.0", blockedAt: 1 }] }, allowed: false },
  { name: "empty version history", result: { versions: [] }, allowed: true },
  { name: "empty legacy version history", result: [], allowed: true },
  { name: "unrecognized history", result: { versions: {} }, allowed: true },
])("keeps the listing note truthful without a confirmed latest version ($name)", async ({ result, allowed }) => {
  const portal = vi.spyOn(api, "portal").mockResolvedValueOnce(result);
  await show(entry({ whatsNew: "Notes from the listed package." }));
  await vi.waitFor(() => expect(notes()[0]?.textContent).toBe("Notes from the listed package."));
  const row = notes()[0]?.previousElementSibling;
  expect(row?.textContent).toContain("listed");
  expect(row?.textContent).not.toContain("latest");
  expect([...document.body.querySelectorAll("button")].some(button => button.textContent === "Install")).toBe(allowed);
  expect(retryHistory()).toBeUndefined();
  expect(portal.mock.calls).toEqual([["prt_1", "GET", versionsPath]]);
});

it("keeps cached listing notes when the visit changes without reusing latest-history evidence", async () => {
  const prior = contexts.peek();
  const portal = vi.spyOn(api, "portal").mockResolvedValueOnce({ versions: [{ version: "1.2.0" }] });
  try {
    activeWorkspace("a");
    await show(entry({ whatsNew: "Listed package notes." }));
    await vi.waitFor(() => expect(notes()[0]?.previousElementSibling?.textContent).toContain("latest"));
    await act(() => { activeWorkspace("b"); activeWorkspace("a"); });
    expect(notes()[0]?.textContent).toBe("Listed package notes.");
    expect(notes()[0]?.previousElementSibling?.textContent).toContain("listed");
    expect(portal.mock.calls).toEqual([["prt_1", "GET", versionsPath]]);
  } finally {
    await act(() => { render(null, root); contexts.value = prior; });
  }
});

describe("release notes in the versions list", () => {
  it("shows the current version's notes under that row only", async () => {
    await open(entry({ whatsNew: "Faster cards." }));
    expect(notes()).toHaveLength(1);
    expect(notes()[0].textContent).toBe("Faster cards.");
    expect(notes()[0].previousElementSibling?.textContent).toContain("1.2.0");
  });

  it("shows nothing when there are no notes", async () => {
    await open(entry({ whatsNew: null }));
    expect(notes()).toHaveLength(0);
  });

  it("does not repeat the notes the update block already shows", async () => {
    await open(entry({ whatsNew: "Faster cards.", installed: true, installedVersion: "1.1.0", updateAvailable: true }));
    expect(document.body.querySelector("[data-testid=whats-new]")?.textContent).toContain("Faster cards.");
    expect(notes()).toHaveLength(0);
  });

  it("names new permissions by their label, not the capability id", async () => {
    await open(entry({ whatsNew: "Sync.", installed: true, installedVersion: "1.1.0", updateAvailable: true,
      permissionsAdded: [{ id: "net", label: "Use the network", change: "new" }, { id: "fs", label: "Read your files", change: "wider" }] }));
    const text = document.body.querySelector("[data-testid=whats-new]")?.textContent ?? "";
    expect(text).toContain("Asks for more: Use the network, Read your files (wider).");
    expect(text).not.toContain("net,");
  });
});
