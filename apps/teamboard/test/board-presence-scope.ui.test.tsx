// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { useBoardPresence } from "../src/Collaboration";

const sdk = vi.hoisted(() => ({
  open: vi.fn(),
  scopeListeners: new Set<(scope: { key: string }) => void>(),
}));
vi.mock("@mini/sdk", () => ({ mini: { collab: {
  room: sdk.open,
  onScope: (change: (scope: { key: string }) => void) => {
    sdk.scopeListeners.add(change);
    return () => sdk.scopeListeners.delete(change);
  },
} } }));

const fixtureRoom = (workspaceId: string) => {
  const closed = vi.fn();
  let open = true;
  return { scope: { key: workspaceId, workspaceId }, closed, setPresence: vi.fn(), close: () => {
    if (open) { open = false; closed(); }
  } };
};
function Probe({ selection }: { selection: string }) {
  const room = useBoardPresence(true, selection);
  return <output>{room?.scope.workspaceId ?? "No active room"}</output>;
}

it("stops using the previous presence room even if the next scoped join fails", async () => {
  const first = fixtureRoom("previous workspace");
  const next = fixtureRoom("current workspace");
  let refuse: (error: Error) => void = () => {};
  const held = new Promise<never>((_, reject) => { refuse = reject; });
  sdk.open.mockResolvedValueOnce(first).mockReturnValueOnce(held).mockResolvedValueOnce(next);
  const root = document.body.appendChild(document.createElement("div"));
  const show = (selection: string) => act(async () => render(<Probe selection={selection} />, root));
  const changeScope = () => act(() => { for (const change of sdk.scopeListeners) change(next.scope); });
  try {
    await show("previous-task");
    await vi.waitFor(() => expect(root.textContent).toBe("previous workspace"));
    expect(first.setPresence).toHaveBeenCalledExactlyOnceWith({ selection: ["previous-task"], editing: null });
    await act(() => {
      for (const change of sdk.scopeListeners) change(next.scope);
      first.close(); // The SDK independently closes a room when the Shell changes its scope.
    });
    expect(sdk.open).toHaveBeenCalledTimes(2);
    expect(first.closed).toHaveBeenCalledOnce();
    expect(root.textContent).toBe("No active room");
    await show("current-task");
    await act(async () => { refuse(new Error("Fixture new scope unavailable")); await held.catch(() => {}); });
    expect(first.setPresence).toHaveBeenCalledTimes(1);
    expect(root.textContent).toBe("No active room");
    await changeScope();
    await vi.waitFor(() => expect(root.textContent).toBe("current workspace"));
    expect(next.setPresence).toHaveBeenCalledExactlyOnceWith({ selection: ["current-task"], editing: null });
    expect(first.closed).toHaveBeenCalledOnce();
  } finally {
    refuse(new Error("Fixture finished"));
    await held.catch(() => {});
    await act(() => render(null, root));
    root.remove();
    sdk.open.mockReset();
  }
});

it("keeps a valid room while a same-scope refresh fails", async () => {
  const room = fixtureRoom("same workspace");
  sdk.open.mockResolvedValueOnce(room).mockRejectedValueOnce(new Error("Fixture refresh unavailable"));
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<Probe selection="same-task" />, root));
    await vi.waitFor(() => expect(root.textContent).toBe("same workspace"));
    await act(async () => { for (const change of sdk.scopeListeners) change(room.scope); });
    expect(sdk.open).toHaveBeenCalledTimes(2);
    expect(root.textContent).toBe("same workspace");
    expect(room.closed).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    sdk.open.mockReset();
  }
});
