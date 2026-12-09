// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { normSearch } from "./projectsearch";
import { ProjectSearch } from "./sections/ProjectSearch";
import type { Snapshot } from "./types";

const mocks = vi.hoisted(() => ({ projectSearch: vi.fn(), snapshot: vi.fn(), openView: vi.fn() }));
vi.mock("./portal", async (original) => ({ ...(await original<typeof import("./portal")>()), ...mocks }));
vi.mock("./host", async (original) => ({
  ...(await original<typeof import("./host")>()), mini: { ui: { openView: mocks.openView, toast: vi.fn() } },
}));

it("only hands project search picks to Agent while their search is open", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const project = { id: "p1", name: "Pilot", workspaceId: "ws1", workspaceName: "Team" };
  const results = normSearch({ project, results: [{ id: "s1", source: "note", title: "A shared note", projectId: "p1" }] }, "p1");
  const snap: Snapshot = { id: "s1", projectId: "p1", workspaceId: "ws1", title: "A shared note", kind: "note", authorId: "u1", createdAt: 1, body: "Synthetic source" };
  const checkbox = () => {
    const c = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!c) throw new Error("no checkbox");
    return c;
  };
  const button = (label: string) => {
    const b = [...root.querySelectorAll("button")].find(x => x.textContent?.trim() === label);
    if (!b) throw new Error(`no ${label} button`);
    return b;
  };
  const draw = () => render(<ProjectSearch projectId="p1" projectName="Pilot" />, root);
  const choose = async () => {
    await act(async () => { button("Search").click(); });
    act(() => checkbox().click());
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
