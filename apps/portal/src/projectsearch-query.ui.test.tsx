// @vitest-environment happy-dom
import { PortalError } from "./host";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { normSearch } from "./projectsearch";
import { ProjectSearch } from "./sections/ProjectSearch";

const must = <T,>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const { search, request } = vi.hoisted(() => ({ search: vi.fn(), request: vi.fn() }));
vi.mock("./host", async original => ({
  ...(await original<typeof import("./host")>()), mini: { portal: { request },
    request: (method: string, path: string, body: unknown, init: RequestInit) => {
      const route = /^\/api\/v1\/portal\/([^/]+)(\/projects\/[^/]+\/search(?:\?.*)?)$/.exec(path);
      if (!route || method !== "GET" || body !== undefined || init.cache !== "no-store" || !init.signal) {
        throw new Error("Unexpected scoped search request");
      }
      return request(decodeURIComponent(must(route[1], "workspace")), method, must(route[2], "search path"), body);
    },
  },
}));
vi.mock("./portal", async original => ({ ...(await original<typeof import("./portal")>()), projectSearch: search }));
// What the team is working from is drawn from the session's projects (kept-by-teams.ui.test.tsx); this person has none, so nothing of it is read here.
vi.mock("./session", async (original) => ({ ...(await original<typeof import("./session")>()), useSession: () => ({ account: "acct", me: { user: { id: "me" } }, org: { id: "org", workspaces: [] } }) }));

it("reports the first project search and limits an empty result to the records it can search", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const project = { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  // Historical Portals may return machine-readable shared objects that this view does not list as notes.
  const view = normSearch({ project, query: "", results: [
    { source: "note", id: "record", projectId: "p1", title: "Review envelope", snippet: '{"type":"evidence-review"}' },
  ] }, "p1");
  expect(view.results).toHaveLength(0);
  let finish!: (value: typeof view) => void;
  const held = new Promise<typeof view>(resolve => { finish = resolve; });
  search.mockReset().mockReturnValueOnce(held);
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    const button = must([...root.querySelectorAll("button")].find(b => b.textContent === "Search"), "Search");
    const said = must(root.querySelector('[role="status"]'), "line for what is found");
    expect(said.textContent).toBe("");
    await act(() => { button.click(); button.click(); });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Searching this project…");
    expect(root.textContent).not.toContain("Nothing found");
    await act(async () => { finish(view); await held; });
    expect(root.textContent).toContain("No shared task titles, published notes or research packets were returned");
    await vi.waitFor(() => expect(said.textContent).toBe("Nothing found"));
    expect(said.isConnected).toBe(true);
    expect(root.textContent).not.toContain("Nothing is shared in this project");
    expect(root.textContent).not.toContain("Searching this project…");
    expect(root.textContent).not.toContain("Review envelope");
    expect(search.mock.calls.map(([p, q]) => [p, q])).toEqual([["p1", ""]]);
  } finally {
    finish(view);
    await act(() => render(null, root));
    root.remove();
    search.mockReset();
  }
});

it("searches the exact latest text and discards results after the query changes", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const project = { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  const result = (query: string, title: string) => normSearch({ query, project, results: [{ id: title, title, source: "task", projectId: "p1" }] }, "p1");
  const original = result("old", "Old fixture title"), latest = result("new", "New fixture title");
  let release!: (value: ReturnType<typeof result>) => void;
  const held = new Promise<ReturnType<typeof result>>(resolve => { release = resolve; });
  search.mockReset().mockReturnValueOnce(held).mockResolvedValue(latest);
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Search Pilot"]') as HTMLInputElement;
    const type = (value: string) => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); };
    const enter = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await act(() => { type("old"); enter(); enter(); });
    expect(search.mock.calls.map(([project, query]) => [project, query])).toEqual([["p1", "old"]]);
    await act(() => type("new"));
    await act(async () => { release(original); await held; });
    expect(root.textContent).not.toContain("Old fixture title");
    expect(input.value).toBe("new");
    expect(search).toHaveBeenCalledTimes(1);
    await act(async () => { enter(); await Promise.resolve(); });
    expect(search.mock.calls.map(([project, query]) => [project, query])).toEqual([["p1", "old"], ["p1", "new"]]);
    await vi.waitFor(() => expect(root.textContent).toContain("New fixture title"));
  } finally {
    release(original);
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["response", "error"])("lets an explicit replacement query supersede a pending search (%s)", async oldOutcome => {
  const root = document.body.appendChild(document.createElement("div"));
  const project = { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  const result = (query: string, title: string) => normSearch({ query, project,
    results: [{ id: query, title, source: "task", projectId: "p1" }] }, "p1");
  const late = result("old", "Obsolete task"), latest = result("new", "Current task");
  let resolveOld!: (value: typeof late) => void;
  let rejectOld!: (reason: unknown) => void;
  const held = new Promise<typeof late>((resolve, reject) => { resolveOld = resolve; rejectOld = reject; });
  search.mockReset().mockReturnValueOnce(held).mockResolvedValueOnce(latest);
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Search Pilot"]'), "input");
    const type = (value: string) => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); };
    const enter = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await act(() => { type("old"); enter(); });
    expect(search).toHaveBeenCalledTimes(1);
    const oldSignal = search.mock.calls[0]?.[2] as AbortSignal | undefined;
    await act(() => type("new"));
    expect(search).toHaveBeenCalledTimes(1);
    await act(() => { enter(); enter(); });
    expect(search.mock.calls.map(([project, query]) => [project, query]), "A newer explicit search must not wait for an obsolete read")
      .toEqual([["p1", "old"], ["p1", "new"]]);
    expect(oldSignal?.aborted).toBe(true);
    await vi.waitFor(() => expect(root.textContent).toContain("Current task"));
    await act(async () => {
      if (oldOutcome === "error") rejectOld(new Error("Late failed search"));
      else resolveOld(late);
    });
    expect(root.textContent).toContain("Current task");
    expect(root.textContent).not.toContain("Obsolete task");
    expect(root.textContent).not.toContain("Search not available");
    expect(search).toHaveBeenCalledTimes(2);
  } finally {
    resolveOld(late);
    await act(() => render(null, root));
    root.remove();
    search.mockReset();
  }
});

it("sends only the final composed project search query on explicit Search", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const project = { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  search.mockReset().mockResolvedValue(normSearch({ query: "計画", project, results: [] }, "p1"));
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Search Pilot"]') as HTMLInputElement;
    const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Search") as HTMLButtonElement;
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "keik";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      button.click();
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(search).not.toHaveBeenCalled();
    await act(() => {
      input.value = "計画";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      expect(search).not.toHaveBeenCalled();
      button.click();
      button.click();
    });
    expect(search.mock.calls.map(([project, query]) => [project, query])).toEqual([["p1", "計画"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not show a search response for a different project", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const response = (id: string, name: string, title: string) => ({
    project: { id, name, workspaceId: "ws1", workspaceName: "Team" }, query: "brief",
    results: [{ id: "note-1", title, source: "note", projectId: id, snippet: `${title} snippet` }],
  });
  search.mockReset().mockImplementationOnce(async (p: string) => normSearch(response("p2", "Wrong project", "Foreign note"), p))
    .mockImplementationOnce(async (p: string) => normSearch(response("p1", "Pilot", "Current project note"), p));
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Search Pilot"]');
    const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Search");
    if (!input || !button) throw new Error("Missing search controls");
    await act(() => {
      input.value = "brief";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      button.click();
    });
    await vi.waitFor(() => expect(root.textContent).toContain("Portal returned search results for a different project."));
    expect(root.textContent).not.toContain("Foreign note");
    expect(root.textContent).not.toContain("Wrong project");
    expect(root.querySelector('[aria-label="Search results"]')).toBeNull();
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    await act(() => button.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Current project note"));
    expect(root.textContent).not.toContain("Foreign note");
    expect(search.mock.calls.map(([project, query]) => [project, query])).toEqual([["p1", "brief"], ["p1", "brief"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("fetches newer results when Search repeats the same project query", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const portal = await vi.importActual<typeof import("./portal")>("./portal");
  portal.setAccount("fixture-search-refresh");
  portal.clearPortalGetCache();
  const result = (title: string) => ({ query: "brief",
    project: { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" },
    results: [{ id: title, title, source: "task", projectId: "p1" }] });
  request.mockReset().mockResolvedValueOnce(result("Initial fixture title")).mockResolvedValueOnce(result("Updated fixture title"));
  search.mockReset().mockImplementation(portal.projectSearch);
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Search Pilot"]');
    const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Search");
    if (!input || !button) throw new Error("Missing search controls");
    await act(() => {
      input.value = "brief";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      button.click();
    });
    await vi.waitFor(() => expect(root.textContent).toContain("Initial fixture title"));
    await act(() => button.click());
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
    await vi.waitFor(() => expect(root.textContent).toContain("Updated fixture title"));
    expect(root.textContent).not.toContain("Initial fixture title");
  } finally {
    await act(() => render(null, root));
    root.remove();
    portal.clearPortalGetCache();
    portal.setAccount("");
    request.mockReset();
    search.mockReset();
  }
});

it.each([false, true])("does not present a cached empty search as current during a repeat (edit: %s)", async edit => {
  const root = document.body.appendChild(document.createElement("div"));
  const project = { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  const empty = normSearch({ query: "brief", project, results: [] }, "p1");
  const fresh = normSearch({ query: "brief", project, results: [{ id: "task-1", title: "New shared task", source: "task", projectId: "p1" }] }, "p1");
  let release!: (result: typeof fresh) => void;
  const held = new Promise<typeof fresh>(resolve => { release = resolve; });
  search.mockReset().mockResolvedValueOnce(empty).mockReturnValueOnce(held);
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Search Pilot"]');
    const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Search");
    if (!input || !button) throw new Error("Missing search controls");
    const type = (value: string) => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => { type("brief"); button.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Nothing found"));
    await act(() => { button.click(); button.click(); });
    expect(search.mock.calls.map(([project, query]) => [project, query])).toEqual([["p1", "brief"], ["p1", "brief"]]);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Searching this project…");
    expect(root.textContent).not.toContain("Nothing found");
    await act(() => type(" brief "));
    expect(root.textContent).toContain("Searching this project…");
    if (edit) {
      await act(() => type("other"));
      expect(root.textContent).not.toContain("Searching this project…");
    }
    await act(async () => { release(fresh); await held; });
    expect(root.textContent).not.toContain("Searching this project…");
    if (edit) expect(root.textContent).not.toContain("New shared task");
    else expect(root.textContent).toContain("New shared task");
    expect(search).toHaveBeenCalledTimes(2);
  } finally {
    release(fresh);
    await act(() => render(null, root));
    root.remove();
    search.mockReset();
  }
});

it.each(["network_error", "not_found", "query_changed"])("retains only verified same-query picks after a search interruption: %s", async scenario => {
  const root = document.body.appendChild(document.createElement("div"));
  const projectId = "p1";
  const project = { id: projectId, name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  const row = (id: string, title: string) => ({ id, title, source: "task", projectId });
  const kept = row("task-1", "Publish draft"), retired = row("task-2", "Outline review");
  search.mockReset().mockResolvedValueOnce(normSearch({ project, query: "brief", results: [kept, retired] }, projectId))
    .mockRejectedValueOnce(new PortalError(scenario === "not_found" ? "not_found" : "network_error", "Temporarily unavailable"))
    .mockImplementation(async (_: string, query: string) => normSearch({ project, query, results: [kept] }, projectId));
  try {
    await act(() => render(<ProjectSearch projectId={projectId} projectName="Pilot" />, root));
    const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Search Pilot"]'), "input");
    const button = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Search"), "button");
    const pick = (title: string) => root.querySelector<HTMLInputElement>(`input[aria-label='Pick "${title}" for the Agent']`);
    const type = (text: string) => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => { type("brief"); button.click(); });
    await vi.waitFor(() => expect(pick(kept.title)).not.toBeNull());
    await act(() => { must(pick(kept.title), "kept pick").click(); must(pick(retired.title), "retired pick").click(); });
    expect(root.textContent).toContain("Ask the Agent with 2");
    await act(() => button.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Search not available"));
    expect(root.querySelector('[aria-label="Search results"]')).toBeNull();
    expect(root.textContent).not.toContain("Ask the Agent with 2");
    if (scenario === "query_changed") await act(() => type("another brief"));
    await act(() => button.click());
    await vi.waitFor(() => expect(pick(kept.title)).not.toBeNull());
    expect(pick(kept.title)?.checked).toBe(scenario === "network_error");
    expect(pick(retired.title)).toBeNull();
    expect(search.mock.calls.map(([project, query]) => [project, query])).toEqual([[projectId, "brief"], [projectId, "brief"],
      [projectId, scenario === "query_changed" ? "another brief" : "brief"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    search.mockReset();
  }
});

it("describes the exact kind and version of a same-titled local pick before any Agent action", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const project = { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  const same = { projectId: "p1", title: "Launch plan" };
  const view = normSearch({ project, query: "", results: [
    { ...same, source: "task", id: "task-plan" },
    { ...same, source: "packet", id: "old-plan", revision: 1, supersededBy: "new-plan", createdBy: { id: "u1", name: "Amy" } },
    { ...same, source: "packet", id: "new-plan", revision: 2, createdBy: { id: "u2", name: "Bea" } },
  ] }, "p1");
  search.mockReset().mockResolvedValueOnce(view);
  request.mockClear();
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    const button = must([...root.querySelectorAll("button")].find(b => b.textContent === "Search"), "Search");
    await act(() => button.click());
    await vi.waitFor(() => expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(3));
    const picks = [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(picks.map(p => p.getAttribute("aria-label"))).toEqual(Array.from({ length: 3 }, () => 'Pick "Launch plan" for the Agent'));
    const references = picks.map(p => must(p.getAttribute("aria-describedby"), "exact result description id"));
    expect(new Set(references).size).toBe(3);
    expect(references.map(id => root.ownerDocument.getElementById(id)?.textContent)).toEqual([
      "Task", "Research packet. Historical. Version 1. Shared by Amy", "Research packet. Current. Version 2. Shared by Bea",
    ]);
    await act(() => { must(picks[1], "historical result").click(); });
    expect(picks.map(p => p.checked)).toEqual([false, true, false]);
    expect(root.textContent).toContain("Ask the Agent with 1");
    expect(search).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    search.mockReset();
  }
});
