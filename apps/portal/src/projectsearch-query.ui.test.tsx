// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { normSearch } from "./projectsearch";
import { ProjectSearch } from "./sections/ProjectSearch";

const search = vi.hoisted(() => vi.fn());
vi.mock("./portal", async original => ({ ...(await original<typeof import("./portal")>()), projectSearch: search }));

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
    expect(search).toHaveBeenCalledExactlyOnceWith("p1", "old");
    await act(() => type("new"));
    await act(async () => { release(original); await held; });
    expect(root.textContent).not.toContain("Old fixture title");
    expect(input.value).toBe("new");
    expect(search).toHaveBeenCalledTimes(1);
    await act(async () => { enter(); await Promise.resolve(); });
    expect(search.mock.calls).toEqual([["p1", "old"], ["p1", "new"]]);
    await vi.waitFor(() => expect(root.textContent).toContain("New fixture title"));
  } finally {
    release(original);
    await act(() => render(null, root));
    root.remove();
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
    expect(search).toHaveBeenCalledExactlyOnceWith("p1", "計画");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not show a search response for a different project", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const response = (id: string, name: string, title: string) => ({
    project: { id, name, workspaceId: "ws1", workspaceName: "Team" }, query: "brief",
    results: [{ id: "note-1", title, source: "note", projectId: id, snippet: title + " snippet" }],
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
    expect(search.mock.calls).toEqual([["p1", "brief"], ["p1", "brief"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
