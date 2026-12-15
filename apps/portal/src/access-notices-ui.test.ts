// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { AccessNotices, ProjectUnavailable } from "./sections/AccessNotices";
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };


const { read, milestones } = vi.hoisted(() => ({ read: vi.fn(), milestones: vi.fn() }));
vi.mock("./portal", async (orig) => ({ ...await orig<typeof import("./portal")>(), accessNotices: read, milestones }));

it("keeps the last access notice visible during an outage and retries the read", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const notice = { id: "notice-1", scopeKind: "project", scopeId: "project-1", scopeName: "Fixture project" };
  read.mockResolvedValueOnce([notice]).mockRejectedValueOnce(new Error("Fixture notice outage")).mockResolvedValueOnce([]);
  try {
    await act(() => render(h(AccessNotices, {}), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture project"));
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["members"] } })); });
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check access notices."));
    expect(root.textContent).toContain("Fixture project");
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry access notices");
    if (!retry) throw new Error("Missing access notices retry");
    await act(() => retry.click());
    await vi.waitFor(() => expect(root.textContent).toBe(""));
    expect(read).toHaveBeenCalledTimes(3);
  } finally {
    await act(() => render(null, root));
    root.remove();
    read.mockReset();
  }
});

it("lets people retry an unavailable project-link check without claiming access was lost", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  milestones.mockRejectedValueOnce({ status: 503, message: "Fixture project check unavailable" }).mockResolvedValueOnce([]);
  try {
    await act(() => render(h(ProjectUnavailable, { id: "exact-project" }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check project access."));
    expect(root.textContent).not.toContain("You lost access");
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry project access");
    if (!retry) throw new Error("Missing project access retry");
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(root.textContent).toBe(""));
    expect(milestones.mock.calls).toEqual([["exact-project"], ["exact-project"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    milestones.mockReset();
  }
});

it.each([false, true])("keeps one explicit Home notice retry visible while pending (saved row: %s)", async hasKnown => {
  const root = document.body.appendChild(document.createElement("div"));
  const notice = { id: "notice-1", scopeKind: "project", scopeId: "project-1", scopeName: "Fixture project" };
  let finish!: (rows: (typeof notice)[]) => void;
  const held = new Promise<(typeof notice)[]>(resolve => { finish = resolve; });
  if (hasKnown) read.mockResolvedValueOnce([notice]);
  read.mockRejectedValueOnce(new Error("Fixture notice outage")).mockReturnValueOnce(held);
  try {
    await act(() => render(h(AccessNotices, {}), root));
    if (hasKnown) {
      await vi.waitFor(() => expect(root.textContent).toContain("Fixture project"));
      await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["members"] } })); });
    }
    const retry = await vi.waitFor(() => {
      const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry access notices");
      expect(found).toBeDefined();
      return must(found, "Retry access notices button");
    });
    const before = read.mock.calls.length;
    await act(() => { retry.click(); retry.click(); });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Checking access notices…");
    expect(read).toHaveBeenCalledTimes(before + 1);
    if (hasKnown) expect(root.textContent).toContain("Fixture project");
    else expect(root.textContent).not.toContain("Fixture project");
    await act(async () => { finish([]); await held; });
    await vi.waitFor(() => expect(root.textContent).toBe(""));
    expect(read).toHaveBeenCalledTimes(before + 1);
  } finally {
    finish([]);
    await act(() => render(null, root));
    root.remove();
    read.mockReset();
  }
});

it("shows the existing project-link check is pending before and during a deliberate Retry", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let fail!: (error: unknown) => void;
  let finish!: (rows: []) => void;
  const initial = new Promise((_resolve, reject) => { fail = reject; });
  const held = new Promise<[]>(resolve => { finish = resolve; });
  milestones.mockReturnValueOnce(initial).mockReturnValueOnce(held);
  const status = () => root.querySelector('[role="status"]')?.textContent;
  try {
    await act(() => render(h(ProjectUnavailable, { id: "exact-project" }), root));
    expect(status()).toBe("Checking project access…");
    await act(async () => { fail({ status: 503, message: "Fixture project check unavailable" }); await initial.catch(() => undefined); });
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check project access."));
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry project access");
    if (!retry) throw new Error("Missing project retry");
    await act(() => { retry.click(); retry.click(); });
    expect(status()).toBe("Checking project access…");
    expect(root.textContent).not.toContain("You lost access");
    await act(async () => { finish([]); await held; });
    await vi.waitFor(() => expect(root.textContent).toBe(""));
    expect(milestones.mock.calls).toEqual([["exact-project"], ["exact-project"]]);
  } finally {
    void initial.catch(() => undefined);
    fail(new Error("fixture closed"));
    finish([]);
    await act(() => render(null, root));
    root.remove();
    milestones.mockReset();
  }
});
