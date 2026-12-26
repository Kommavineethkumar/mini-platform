// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, expect, it, vi } from "vitest";
import { normSearch } from "./projectsearch";
import { ProjectSearch } from "./sections/ProjectSearch";
import type { Snapshot } from "./types";

const mocks = vi.hoisted(() => ({ workspace: { workspace: "fixture-workspace" }, projectSearch: vi.fn(), snapshot: vi.fn(), openView: vi.fn() }));
vi.mock("./portal", async (original) => ({ ...(await original<typeof import("./portal")>()), ...mocks }));
vi.mock("./host", async (original) => ({
  ...(await original<typeof import("./host")>()), mini: { context: mocks.workspace, ui: { openView: mocks.openView, toast: vi.fn() } },
}));
// What the team is working from is drawn from the session's projects (kept-by-teams.ui.test.tsx); this person has none, so nothing of it is read here.
vi.mock("./session", async (original) => ({ ...(await original<typeof import("./session")>()), useSession: () => ({ account: "acct", me: { user: { id: "me" } }, org: { id: "org", workspaces: [] } }) }));

beforeEach(() => {
  mocks.workspace.workspace = "fixture-workspace";
  for (const mock of [mocks.projectSearch, mocks.snapshot, mocks.openView]) mock.mockReset();
});

/** Waits until the search shows at least one result checkbox. */
const waitForResultCheckbox = (root: HTMLElement) =>
  vi.waitFor(() => expect(root.querySelector('input[type="checkbox"]')).not.toBeNull());

it.each(["recheck", "body"])("lets an edited query supersede an abandoned result preview held at its %s", async stage => {
  const root = document.body.appendChild(document.createElement("div"));
  const project = { id: "p1", name: "Pilot", workspaceId: "ws", workspaceName: "Team" };
  const records = (query: string) => normSearch({ project, query, results: [
    { id: query, title: `Note ${query}`, projectId: "p1", source: "note" },
  ] }, "p1");
  const detail = (query: string): Snapshot => ({ id: query, title: `Note ${query}`, projectId: "p1", workspaceId: "ws",
    kind: "note", authorId: "u1", createdAt: 1, body: `Shared ${query}` });
  let finishOld!: () => void, finishNew!: () => void;
  const oldGate = new Promise<void>(r => { finishOld = r; }), newGate = new Promise<void>(r => { finishNew = r; });
  let oldReads = 0;
  mocks.projectSearch.mockImplementation(async (_project: string, query: string) => {
    if (query === "old" && ++oldReads === 2 && stage === "recheck") await oldGate;
    return records(query);
  });
  mocks.snapshot.mockImplementation(async (id: string) => {
    if (id === "old") await oldGate;
    else if (id === "new") await newGate;
    return detail(id);
  });
  const btn = (label: string) => {
    const b = [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
    if (!b) throw new Error(`Missing ${label}`);
    return b;
  };
  const type = (value: string) => {
    const el = root.querySelector<HTMLInputElement>('input[aria-label="Search Pilot"]');
    if (!el) throw new Error("Missing query");
    el.value = value; el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    await act(() => { type("old"); btn("Search").click(); });
    await waitForResultCheckbox(root);
    await act(() => btn("Note old").click());
    await vi.waitFor(() => expect(oldReads).toBe(2));
    if (stage === "body") await vi.waitFor(() => expect(mocks.snapshot).toHaveBeenCalledWith("old"));
    await act(() => type(" old "));
    expect(btn("Search").disabled).toBe(true); // equivalent text does not abandon a preview
    await act(() => type("new"));
    expect(btn("Search").disabled).toBe(false);
    await act(() => { btn("Search").click(); btn("Search").click(); });
    await waitForResultCheckbox(root);
    await act(() => btn("Note new").click());
    await vi.waitFor(() => expect(mocks.snapshot).toHaveBeenCalledWith("new"));
    await act(async () => { finishOld(); await oldGate; });
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(btn("Search").disabled).toBe(true); // the old finally cannot retire the newer preview
    await act(() => btn("Note new").click());
    expect(mocks.snapshot.mock.calls.map(([id]) => id)).toEqual(stage === "body" ? ["old", "new"] : ["new"]);
    await act(async () => { finishNew(); await newGate; });
    await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')?.textContent).toContain("Shared new"));
    expect(root.textContent).not.toContain("Shared old");
    expect(mocks.projectSearch.mock.calls.map(([p, q]) => [p, q])).toEqual([
      ["p1", "old"], ["p1", "old"], ["p1", "new"], ["p1", "new"],
    ]);
    expect(mocks.openView).not.toHaveBeenCalled();
  } finally {
    finishOld(); finishNew();
    await act(() => render(null, root)); root.remove();
  }
});

it.each(["reordered", "outside focus", "pointer", "same order"] as const)(
  "uses the exact keyboard-opened project result as Dialog's return target (%s)", async scenario => {
    const root = document.body.appendChild(document.createElement("div"));
    const project = { id: "p1", name: "Pilot", workspaceId: "ws", workspaceName: "Team" };
    const results = ["a", "b", "c"].map(id => ({ id, title: "Launch plan", snippet: `Evidence ${id}`, projectId: "p1", source: "note" }));
    const list = (items: typeof results) => normSearch({ project, results: items, query: "plan" }, "p1");
    mocks.projectSearch.mockResolvedValueOnce(list(results))
      .mockResolvedValueOnce(list(scenario === "same order" ? results : results.slice().reverse()));
    let release!: (snapshot: Snapshot) => void;
    const held = new Promise<Snapshot>(resolve => { release = resolve; });
    const snapshot: Snapshot = { id: "a", title: "Launch plan", kind: "note", projectId: "p1", authorId: "u1", createdAt: 1, body: "Exact shared body a" };
    mocks.snapshot.mockReturnValueOnce(held);
    const active = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      await act(() => render(<><button type="button">Independent control</button><ProjectSearch projectId="p1" projectName="Pilot" /></>, root));
      const outside = root.querySelector("button");
      const query = root.querySelector<HTMLInputElement>('input[aria-label="Search Pilot"]');
      if (!outside || !query) throw new Error("Missing search controls");
      await act(() => {
        query.value = "plan";
        query.dispatchEvent(new Event("input", { bubbles: true }));
        query.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      await waitForResultCheckbox(root);
      const rows = root.querySelector('ul[aria-label="Search results"]');
      const selected = rows ? [...rows.querySelectorAll("li")].find(row => row.textContent?.includes("Evidence a")) : undefined;
      const opener = selected?.querySelector("button");
      if (!rows || !selected || !opener) throw new Error("Missing exact result");
      const insert = rows.insertBefore.bind(rows);
      // Model the browser's focus reset during a physical move of the connected, focused node.
      const move = vi.spyOn(rows, "insertBefore").mockImplementation((node, sibling) => {
        if (scenario !== "same order" && rows.contains(selected) && document.activeElement === opener) opener.blur();
        return insert(node, sibling);
      });
      try {
        opener.focus();
        await act(() => {
          if (scenario === "pointer") opener.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
          else opener.click();
        });
        await vi.waitFor(() => expect(mocks.snapshot).toHaveBeenCalledWith("a"));
        if (scenario === "outside focus") outside.focus();
        await act(async () => { release(snapshot); await held; });
        const opened = () => root.querySelector('[role="dialog"]');
        await vi.waitFor(() => expect(opened()?.textContent).toContain("Exact shared body a"));
        await vi.waitFor(() => expect(opened()?.contains(document.activeElement)).toBe(true));
        const dialog = opened();
        const close = [...(dialog?.querySelectorAll("button") ?? [])].find(button => button.textContent === "Close");
        if (!close) throw new Error("Missing preview Close");
        await act(() => { close.focus(); close.click(); });
        expect(root.querySelector('[role="dialog"]')).toBeNull();
        if (scenario === "outside focus") expect(document.activeElement).toBe(outside);
        else if (scenario === "pointer") expect(document.activeElement).toBe(document.body);
        else expect(document.activeElement).toBe(opener);
        expect(mocks.projectSearch.mock.calls.map(([p, q]) => [p, q])).toEqual([["p1", "plan"], ["p1", "plan"]]);
        expect(mocks.snapshot).toHaveBeenCalledTimes(1);
        expect(mocks.openView).not.toHaveBeenCalled();
      } finally {
        move.mockRestore();
      }
    } finally {
      release(snapshot);
      await act(() => render(null, root));
      active.mockRestore();
      root.remove();
    }
  },
);

it("keeps a pending Agent handoff single-flight when the text changes", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const project = { id: "p1", name: "Pilot", workspaceId: "ws", workspaceName: "Team" };
  const records = normSearch({ project, query: "", results: [{ id: "s", title: "Shared item", source: "note", projectId: "p1" }] }, "p1");
  mocks.projectSearch.mockResolvedValue(records);
  mocks.snapshot.mockResolvedValue({ id: "s", projectId: "p1", workspaceId: "ws", title: "Shared item", kind: "note", body: "Fixture" });
  let done!: () => void;
  const held = new Promise<void>(r => { done = r; });
  mocks.openView.mockReturnValueOnce(held);
  const btn = (text: string) => [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === text);
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    await act(() => btn("Search")?.click());
    await waitForResultCheckbox(root);
    await act(() => root.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click());
    await act(() => btn("Ask the Agent with 1")?.click());
    await vi.waitFor(() => expect(mocks.openView).toHaveBeenCalledTimes(1));
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Search Pilot"]');
    if (!input) throw new Error("Missing query");
    await act(() => { input.value = "new"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(btn("Search")?.disabled).toBe(true);
    await act(() => btn("Search")?.click());
    expect(mocks.projectSearch).toHaveBeenCalledTimes(2);
    await act(async () => { done(); await held; });
    await vi.waitFor(() => expect(btn("Search")?.disabled).toBe(false));
    expect(mocks.openView).toHaveBeenCalledTimes(1);
  } finally { done(); await act(() => render(null, root)); root.remove(); }
});

it("only hands project search picks to Agent while their search is open", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const project = { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  const results = normSearch({ project, results: [{ id: "s1", source: "note", title: "A shared note", projectId: "p1" }] }, "p1");
  const snap: Snapshot = { id: "s1", projectId: "p1", workspaceId: "ws1", title: "A shared note", kind: "note", authorId: "u1", createdAt: 1, body: "Synthetic source" };
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label) as HTMLButtonElement;
  const draw = () => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root);
  const choose = async () => {
    await act(async () => { button("Search").click(); });
    await waitForResultCheckbox(root);
    act(() => (root.querySelector('input[type="checkbox"]') as HTMLInputElement).click());
    await act(async () => { button("Ask the Agent with 1").click(); });
  };
  let finish!: (s: Snapshot) => void;
  const pending = new Promise<Snapshot>(resolve => { finish = resolve; });
  mocks.projectSearch.mockResolvedValue(results);
  mocks.snapshot.mockReturnValueOnce(pending).mockResolvedValue(snap);
  try {
    act(draw);
    await choose();
    expect(mocks.snapshot).toHaveBeenCalledTimes(1);
    act(() => render(null, root));
    act(draw);
    await act(async () => { finish(snap); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(mocks.openView).not.toHaveBeenCalled();
    await choose();
    await vi.waitFor(() => expect(mocks.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      params: expect.objectContaining({ source: "portal-search", attachments: [expect.objectContaining({ text: expect.stringContaining("Synthetic source") })] }),
    })));
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});

it("rechecks only the sources picked when Ask the Agent is clicked before repaint", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const project = { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  const rows = [{ id: "first", title: "Old pick" }, { id: "second", title: "New pick" }];
  mocks.projectSearch.mockResolvedValue(normSearch({ project, results: rows.map(row => ({ ...row, source: "note", projectId: "p1" })) }, "p1"));
  mocks.snapshot.mockImplementation(async (id: string): Promise<Snapshot> => ({
    id, projectId: "p1", workspaceId: "ws1", title: id === "first" ? "Old pick" : "New pick",
    kind: "note", authorId: "u1", createdAt: 1, body: id === "first" ? "Old fixture source" : "New fixture source",
  }));
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    await act(async () => button("Search").click());
    await waitForResultCheckbox(root);
    const first = root.querySelector<HTMLInputElement>('[aria-label=\'Pick "Old pick" for the Agent\']');
    const second = root.querySelector<HTMLInputElement>('[aria-label=\'Pick "New pick" for the Agent\']');
    if (!first || !second) throw new Error("Missing result picks");
    await act(() => first.click());
    const ask = button("Ask the Agent with 1");
    await act(async () => { first.click(); second.click(); ask.click(); });
    await vi.waitFor(() => expect(mocks.openView).toHaveBeenCalledTimes(1));
    expect(mocks.snapshot.mock.calls.map(([id]) => id)).toEqual(["second"]);
    expect(mocks.openView).toHaveBeenCalledWith(expect.objectContaining({
      params: expect.objectContaining({ attachments: [expect.objectContaining({ text: expect.stringContaining("New fixture source") })] }),
    }));
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["click", "receipt"] as const)("does not hand off earlier project search picks during composition (%s)", async (when) => {
  const root = document.body.appendChild(document.createElement("div"));
  const project = { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  const snap: Snapshot = { id: "s1", projectId: "p1", workspaceId: "ws1", title: "Fixture note", kind: "note", authorId: "u1", createdAt: 1, body: "Synthetic selected source" };
  mocks.projectSearch.mockResolvedValue(normSearch({ project, results: [{ id: snap.id, source: "note", title: snap.title, projectId: "p1" }] }, "p1"));
  let release!: (value: Snapshot) => void;
  const held = new Promise<Snapshot>(resolve => { release = resolve; });
  mocks.snapshot.mockResolvedValue(snap);
  if (when === "receipt") mocks.snapshot.mockReturnValueOnce(held);
  const button = (label: string) => {
    const b = [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
    if (!b) throw new Error(`Missing ${label}`);
    return b;
  };
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    await act(async () => button("Search").click());
    await waitForResultCheckbox(root);
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Search Pilot"]');
    const pick = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!input || !pick) throw new Error("Missing project search controls");
    await act(() => pick.click());
    const ask = button("Ask the Agent with 1");
    if (when === "receipt") {
      await act(async () => ask.click());
      await vi.waitFor(() => expect(mocks.snapshot).toHaveBeenCalledTimes(1));
    }
    await act(async () => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      if (when === "click") ask.click();
      else release(snap);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(mocks.snapshot).toHaveBeenCalledTimes(when === "click" ? 0 : 1);
    await act(() => { input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
    await act(async () => button("Ask the Agent with 1").click());
    await vi.waitFor(() => expect(mocks.openView).toHaveBeenCalledTimes(1));
  } finally {
    release(snap);
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([403, 404])("clears Portal project search titles after lost access (%s)", async (status) => {
  const root = document.body.appendChild(document.createElement("div"));
  const project = { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  const secret = "Old fixture result title";
  const results = (title: string) => normSearch({ project, results: [{ id: "s1", source: "note", title, projectId: "p1", snippet: "Fixture excerpt" }] }, "p1");
  mocks.projectSearch.mockResolvedValueOnce(results(secret))
    .mockRejectedValueOnce({ status }).mockResolvedValueOnce(results("Current fixture note"));
  const button = (label: string) => {
    const b = [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
    if (!b) throw new Error(`Missing ${label}`);
    return b;
  };
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    await act(async () => button("Search").click());
    await waitForResultCheckbox(root);
    expect(root.textContent).toContain(secret);
    const pick = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!pick) throw new Error("Missing the old result");
    await act(() => pick.click());
    await act(async () => button("Ask the Agent with 1").click());
    await vi.waitFor(() => expect(root.textContent).not.toContain(secret));
    expect(root.textContent).toContain("You no longer have access to this project.");
    expect(root.textContent).not.toContain("Fixture excerpt");
    expect(root.textContent).not.toContain("Nothing found");
    expect(mocks.snapshot).not.toHaveBeenCalled();
    expect(mocks.openView).not.toHaveBeenCalled();
    await act(async () => button("Search").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Current fixture note"));
    expect(mocks.projectSearch).toHaveBeenCalledTimes(3);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("discards a refused source from both the refreshed search and the Agent draft", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const project = { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  const deniedId = "refused-source-id";
  const results = normSearch({ project, results: [
    { id: "s1", source: "note", title: "Readable historical note", projectId: "p1", supersededBy: deniedId },
    { id: deniedId, source: "note", title: "Refused fixture title", projectId: "p1", snippet: "Refused fixture snippet" },
  ] }, "p1");
  mocks.projectSearch.mockResolvedValue(results);
  mocks.snapshot.mockImplementation(async (id: string): Promise<Snapshot> => {
    if (id === deniedId) throw { status: 403 };
    return { id, projectId: "p1", workspaceId: "ws1", title: "Readable historical note", kind: "note", authorId: "u1", createdAt: 1, body: "Readable fixture source" };
  });
  const button = (label: string) => {
    const b = [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
    if (!b) throw new Error(`Missing ${label}`);
    return b;
  };
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    await act(async () => button("Search").click());
    await waitForResultCheckbox(root);
    const picks = [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(picks).toHaveLength(2);
    await act(() => { for (const pick of picks) pick.click(); });
    await act(async () => button("Ask the Agent with 2").click());
    await vi.waitFor(() => expect(mocks.openView).toHaveBeenCalledTimes(1));
    expect(root.textContent).not.toContain("Refused fixture title");
    expect(root.textContent).not.toContain("Refused fixture snippet");
    expect(root.textContent).toContain("1 result was left out");
    expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
    expect(mocks.openView.mock.calls[0]?.[0].params.attachments).toEqual([expect.objectContaining({ text: expect.stringContaining("Readable fixture source") })]);
    const handoff = JSON.stringify(mocks.openView.mock.calls);
    expect(handoff).not.toContain("Refused fixture title");
    expect(handoff).not.toContain(deniedId);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not hand off picked evidence after switching workspaces during recheck", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const project = { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  const snap: Snapshot = { id: "s1", projectId: "p1", workspaceId: "ws1", title: "Fixture note", kind: "note", authorId: "u1", createdAt: 1, body: "Synthetic selected source" };
  let release: ((value: Snapshot) => void) | undefined;
  const pending = new Promise<Snapshot>(resolve => { release = resolve; });
  mocks.projectSearch.mockResolvedValue(normSearch({ project, results: [{ id: snap.id, source: "note", title: snap.title, projectId: "p1" }] }, "p1"));
  mocks.snapshot.mockReturnValueOnce(pending).mockResolvedValue(snap);
  const need = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  try {
    await act(() => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root));
    await act(async () => need("Search").click());
    await waitForResultCheckbox(root);
    const pick = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!pick) throw new Error("Missing pick");
    await act(() => pick.click());
    await act(async () => need("Ask the Agent with 1").click());
    await vi.waitFor(() => expect(mocks.snapshot).toHaveBeenCalledTimes(1));
    const finish = release;
    if (!finish) throw new Error("Missing evidence response");
    await act(async () => {
      mocks.workspace.workspace = "different-workspace";
      finish(snap);
      await pending;
    });
    await vi.waitFor(() => expect(need("Ask the Agent with 1").disabled).toBe(false));
    expect(mocks.openView).not.toHaveBeenCalled();
    mocks.workspace.workspace = "fixture-workspace";
    await act(async () => need("Ask the Agent with 1").click());
    await vi.waitFor(() => expect(mocks.openView).toHaveBeenCalledTimes(1));
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
