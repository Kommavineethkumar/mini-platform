// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { RevokeAgentProgressAccess } from "../src/ui/RevokeAgentProgressAccess";
import { SavedAgentProgress } from "../src/ui/SavedAgentProgress";
import type { Controller } from "../src/ui/controller";

const must = <T,>(value: T | null | undefined, what = "element"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

it("keeps checkpoint access when a canceled revocation confirmation arrives before repaint", async () => {
  const root = document.createElement("div");
  const revokeAgentProgress = vi.fn(async () => {});
  const c = { canPreviewTaskGraphProgress: () => true, revokeAgentProgress } as unknown as Controller;
  const button = (label: string) => {
    const node = [...root.querySelectorAll("button")].find(b => b.textContent === label);
    if (!node) throw new Error(`Missing button: ${label}`);
    return node;
  };
  try {
    await act(() => render(<RevokeAgentProgressAccess c={c} checkpointId="fixture" current={() => true}>Ready</RevokeAgentProgressAccess>, root));
    await act(() => button("Revoke checkpoint access").click());
    const dismissed = button("Confirm revoke access");
    await act(() => {
      button("Keep access").click();
      dismissed.click();
    });
    expect(revokeAgentProgress).not.toHaveBeenCalled();
    await act(() => button("Revoke checkpoint access").click());
    await act(async () => {
      const confirm = button("Confirm revoke access");
      confirm.click();
      confirm.click();
    });
    expect(revokeAgentProgress).toHaveBeenCalledTimes(1);
    expect(revokeAgentProgress).toHaveBeenCalledWith("fixture", expect.any(Function));
    expect(root.textContent).toContain("Access revoked.");
  } finally {
    await act(() => render(null, root));
  }
});

it.each(["current sender receipt", "saved checkpoint"] as const)("can recheck a revocation not yet recorded from the %s without sending another revoke", async (surface) => {
  const root = document.body.appendChild(document.createElement("div"));
  const id = `agp_${"a".repeat(32)}`;
  const revokeAgentProgress = vi.fn().mockRejectedValue(new Error("Fixture lost the original revoke reply"));
  const readSavedAgentProgress = vi.fn().mockRejectedValue(new Error("Fixture could not read saved status"));
  const checkAgentProgressRevocation = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const c = { mini: { on: () => () => {} }, canPreviewTaskGraphProgress: () => true, revokeAgentProgress,
    readSavedAgentProgress, checkAgentProgressRevocation } as unknown as Controller;
  const saved = surface === "saved checkpoint";
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const click = async (label: string) => {
    const found = button(label);
    if (!found) throw new Error(`Missing ${label}`);
    await act(async () => { found.click(); });
  };
  const check = saved ? "If you shared it, check revocation" : "Check revocation";
  try {
    await act(() => render(saved ? <SavedAgentProgress c={c} />
      : <RevokeAgentProgressAccess c={c} checkpointId={id} current={() => true}>Ready</RevokeAgentProgressAccess>, root));
    if (saved) {
      const field = must(root.querySelector("input"));
      await act(() => { field.value = id; field.dispatchEvent(new Event("input", { bubbles: true })); });
      await click("Check saved status");
    } else {
      await click("Revoke checkpoint access");
      await click("Confirm revoke access");
      expect(root.textContent).toContain("Mini didn’t retry.");
    }

    await click(check);
    expect(root.textContent).toContain("Portal has not recorded revocation for this checkpoint.");
    expect(checkAgentProgressRevocation.mock.calls.map(([checkpoint]) => checkpoint)).toEqual([id]);
    expect(button("Confirm revoke access")).toBeUndefined();
    const recheck = button(check);
    expect(recheck?.disabled).toBe(false);

    await act(async () => { recheck?.click(); recheck?.click(); });
    expect(checkAgentProgressRevocation.mock.calls.map(([checkpoint]) => checkpoint)).toEqual([id, id]);
    expect(root.textContent).toContain(saved ? "Portal recorded revocation for this checkpoint." : "Access revoked.");
    expect(button(check)).toBeUndefined();
    expect(revokeAgentProgress.mock.calls.map(([checkpoint]) => checkpoint)).toEqual(saved ? [] : [id]);
    expect(readSavedAgentProgress.mock.calls).toEqual(saved ? [[id]] : []);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([false, true])("keeps exact saved checkpoint check focus without stealing newer focus (%s)", async (moveFocus) => {
  const root = document.body.appendChild(document.createElement("div"));
  const other = document.body.appendChild(document.createElement("button"));
  const id = "agp_" + "b".repeat(32);
  const readSavedAgentProgress = vi.fn().mockRejectedValue(new Error("No saved status"));
  const revokeAgentProgress = vi.fn();
  let settle!: (value: boolean) => void;
  const checkAgentProgressRevocation = vi.fn((_id: string) => new Promise<boolean>(resolve => { settle = resolve; }));
  const c = { mini: { on: () => () => {} }, canPreviewTaskGraphProgress: () => true, revokeAgentProgress,
    readSavedAgentProgress, checkAgentProgressRevocation } as unknown as Controller;
  try {
    await act(() => render(<SavedAgentProgress c={c} />, root));
    const field = root.querySelector("input")!;
    await act(() => { field.value = id; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { root.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); });
    const check = [...root.querySelectorAll("button")].find(b => b.textContent === "If you shared it, check revocation")!;
    check.focus();
    await act(() => { check.click(); check.click(); });
    expect(document.activeElement).toBe(check);
    expect(check.getAttribute("aria-busy")).toBe("true");
    expect(root.textContent).toContain("Checking whether Portal recorded revocation");
    await act(() => { check.click(); });
    expect(checkAgentProgressRevocation.mock.calls.map(([checkpoint]) => checkpoint)).toEqual([id]);
    await act(async () => { settle(false); });
    expect(document.activeElement).toBe(check);
    expect(check.getAttribute("aria-busy")).toBeNull();
    expect(root.textContent).toContain("Portal has not recorded revocation");
    await act(() => { check.click(); });
    if (moveFocus) other.focus();
    await act(async () => { settle(true); });
    const outcome = [...root.querySelectorAll('[role="status"]')].find(node => node.textContent?.includes("Portal recorded revocation"));
    expect(outcome).toBeDefined();
    expect(document.activeElement).toBe(moveFocus ? other : outcome);
    expect(checkAgentProgressRevocation.mock.calls.map(([checkpoint]) => checkpoint)).toEqual([id, id]);
    expect(readSavedAgentProgress).toHaveBeenCalledExactlyOnceWith(id);
    expect(revokeAgentProgress).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    other.remove();
  }
});

it.each([false, true])("keeps sender receipt revocation check focus without stealing newer focus (%s)", async moveFocus => {
  const root = document.body.appendChild(document.createElement("div"));
  const other = document.body.appendChild(document.createElement("button"));
  const id = "agp_" + "c".repeat(32);
  const revokeAgentProgress = vi.fn().mockRejectedValue(new Error("Fixture lost the initial reply"));
  let settle!: (value: boolean) => void;
  let refuse!: (reason: Error) => void;
  const checkAgentProgressRevocation = vi.fn((_id: string) => new Promise<boolean>((resolve, reject) => {
    settle = resolve;
    refuse = reject;
  }));
  const c = { canPreviewTaskGraphProgress: () => true, revokeAgentProgress, checkAgentProgressRevocation } as unknown as Controller;
  const button = (label: string) => must([...root.querySelectorAll("button")].find(b => b.textContent === label), label);
  try {
    await act(() => render(<RevokeAgentProgressAccess c={c} checkpointId={id} current={() => true}>Ready</RevokeAgentProgressAccess>, root));
    await act(() => button("Revoke checkpoint access").click());
    await act(async () => { button("Confirm revoke access").click(); });
    const check = button("Check revocation");
    check.focus();
    await act(() => { check.click(); check.click(); });
    expect(check.isConnected).toBe(true);
    expect(document.activeElement).toBe(check);
    expect(check.getAttribute("aria-busy")).toBe("true");
    expect(check.disabled).toBe(false);
    expect(root.textContent).toContain("Checking whether Portal recorded revocation");
    await act(() => { check.click(); });
    expect(checkAgentProgressRevocation.mock.calls.map(([checkpoint]) => checkpoint)).toEqual([id]);
    await act(async () => { settle(false); });
    expect(button("Check revocation")).toBe(check);
    expect(document.activeElement).toBe(check);
    expect(check.getAttribute("aria-busy")).toBeNull();
    expect(root.textContent).toContain("Portal has not recorded revocation");

    await act(() => { check.click(); });
    await act(async () => { refuse(new Error("Fixture status unavailable")); });
    expect(button("Check revocation")).toBe(check);
    expect(document.activeElement).toBe(check);
    expect(check.getAttribute("aria-busy")).toBeNull();
    expect(root.textContent).toContain("Revocation status is unavailable");

    await act(() => { check.click(); });
    if (moveFocus) other.focus();
    await act(async () => { settle(true); });
    const outcome = [...root.querySelectorAll('[role="status"]')].find(node => node.textContent?.includes("Access revoked."));
    expect(outcome).toBeDefined();
    expect(check.isConnected).toBe(false);
    expect(document.activeElement).toBe(moveFocus ? other : outcome);
    expect(checkAgentProgressRevocation.mock.calls.map(([checkpoint]) => checkpoint)).toEqual([id, id, id]);
    expect(revokeAgentProgress).toHaveBeenCalledExactlyOnceWith(id, expect.any(Function));
  } finally {
    await act(async () => { settle?.(false); });
    await act(() => render(null, root));
    root.remove();
    other.remove();
  }
});
