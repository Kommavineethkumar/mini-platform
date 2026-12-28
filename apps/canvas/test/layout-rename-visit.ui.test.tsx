// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { MiniCollab } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
const conflict = vi.hoisted(() => class Conflict extends Error {});
vi.mock("@mini/sdk", () => ({ CollabConflictError: conflict }));
vi.mock("@mini/kit", () => ({ useCollabRoom: (r: { status: string; readOnly: boolean } | null) => ({
  status: r?.status ?? "loading", readOnly: r?.readOnly ?? true, entries: [],
}) }));
import { useTeamLayouts, type LayoutsStore } from "../src/useTeamLayouts";

const scope = (key: string) => ({ key, kind: "workspace", role: "member", self: { id: "fictional-member" }, label: { workspace: key },
  capabilities: { canRead: true, canWrite: true } }) as unknown as CollabScope;
const fakeRoom = (s: CollabScope) => ({
  scope: s, status: "live", readOnly: false, close: vi.fn(), get: vi.fn(() => ({ value: { title: "Old" } })),
  patch: vi.fn(async () => {}),
});
const host = document.createElement("div");
afterEach(() => { act(() => render(null, host)); host.remove(); });
it.each(["same", "other", "returned"] as const)("retries a conflicted layout rename only during its reviewed visit (%s)", async (mode) => {
  const a = scope("A"), b = scope("B"), ra = fakeRoom(a), rb = fakeRoom(b);
  let current = a, listener: (() => void) | undefined;
  const collab = { scope: () => current, onScope: (fn: () => void) => { listener = fn; return () => { listener = undefined; }; },
    room: vi.fn(async () => current === a ? ra : rb) } as unknown as MiniCollab;
  let store: LayoutsStore | undefined;
  function Harness() { store = useTeamLayouts({ collab, wanted: true, tell: vi.fn() }); return null; }
  document.body.append(host);
  await act(async () => render(<Harness />, host));
  await vi.waitFor(() => expect(store?.state).toBe("ready"));
  let reject: ((e: Error) => void) | undefined;
  ra.patch.mockImplementationOnce(() => new Promise<void>((_resolve, failed) => { reject = failed; }));
  const work = store?.rename("fixture-layout", "Reviewed title");
  expect(ra.patch).toHaveBeenCalledTimes(1);
  if (mode !== "same") {
    await act(async () => {
      current = b; listener?.();
      if (mode === "returned") { current = a; listener?.(); }
    });
    if (mode === "other") await vi.waitFor(() => expect(store?.where === "B" && store?.state === "ready").toBe(true));
  }
  await act(async () => { reject?.(new conflict("fictional clash")); await work; });
  expect(ra.patch).toHaveBeenCalledTimes(mode === "same" ? 2 : 1);
  expect(rb.patch).not.toHaveBeenCalled();
});
