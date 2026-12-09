// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ProjectAccessRows } from "./sections/ApprovalsQueue";

const fx = vi.hoisted(() => ({ account: "reviewer", decide: vi.fn(async () => {}), confirm: vi.fn() }));
vi.mock("./portal", async original => ({ ...(await original<object>()), getAccount: () => fx.account, decideProjectAccess: fx.decide }));
vi.mock("./kitx", async original => ({ ...(await original<object>()), confirmDialog: fx.confirm }));
const row = { id: "ticket", projectId: "project", projectName: "Fixture", requesterId: "person", requester: "Person", createdAt: 1 };

it.each(["retain", "switch"] as const)("keeps one reviewed project access action when the account will %s", async next => {
  fx.account = "reviewer"; fx.confirm.mockReset(); fx.decide.mockClear();
  const root = document.body.appendChild(document.createElement("div"));
  let resolve!: (approve: boolean) => void;
  const decision = new Promise<boolean>(done => { resolve = done; });
  fx.confirm.mockReturnValue(decision);
  try {
    await act(() => render(<ProjectAccessRows list={[row]} onDecided={() => {}} />, root));
    const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label) as HTMLButtonElement;
    await act(() => { button("Approve").click(); button("Deny").click(); });
    expect(fx.confirm).toHaveBeenCalledTimes(1);
    expect(fx.confirm.mock.calls[0]?.[0]?.title).toBe("Let Person back into Fixture?");
    expect(fx.decide).not.toHaveBeenCalled();
    if (next === "switch") fx.account = "different";
    await act(async () => { resolve(true); await decision; });
    if (next === "switch") expect(fx.decide).not.toHaveBeenCalled();
    else expect(fx.decide).toHaveBeenCalledExactlyOnceWith("project", "ticket", "approve");
  } finally {
    resolve(false);
    await act(() => render(null, root));
    root.remove();
  }
});
it.each(["removed", "renamed", "unchanged"] as const)("checks a %s request after the approval list refreshes", async change => {
  fx.account = "reviewer"; fx.confirm.mockReset(); fx.decide.mockClear();
  const root = document.body.appendChild(document.createElement("div"));
  let resolve!: (approve: boolean) => void;
  const decision = new Promise<boolean>(done => { resolve = done; });
  fx.confirm.mockReturnValueOnce(decision).mockResolvedValueOnce(true);
  const neighbour = { ...row, id: "other" };
  const refreshed = change === "removed" ? [neighbour] : [{ ...row, projectName: change === "renamed" ? "Renamed fixture" : row.projectName }, neighbour];
  const show = (list: typeof row[]) => render(<ProjectAccessRows list={list} onDecided={() => {}} />, root);
  const approve = () => ([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Approve") as HTMLButtonElement).click();
  try {
    await act(() => show([row, neighbour]));
    await act(approve);
    const signal = fx.confirm.mock.calls[0]?.[0]?.signal as AbortSignal;
    await act(() => show(refreshed));
    await act(async () => { resolve(true); await decision; });
    if (change === "unchanged") {
      expect(signal.aborted).toBe(false);
      expect(fx.decide).toHaveBeenCalledExactlyOnceWith("project", "ticket", "approve");
    } else {
      expect(signal.aborted).toBe(true);
      expect(fx.decide).not.toHaveBeenCalled();
      await act(approve);
      expect(fx.decide).toHaveBeenCalledExactlyOnceWith("project", (refreshed[0] as (typeof refreshed)[number]).id, "approve");
    }
  } finally {
    resolve(false);
    await act(() => render(null, root));
    root.remove();
  }
});
