// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { RevokeAgentProgressAccess } from "../src/ui/RevokeAgentProgressAccess";
import { SavedAgentProgress } from "../src/ui/SavedAgentProgress";
import type { Controller } from "../src/ui/controller";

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
  const id = "agp_" + "a".repeat(32);
  const revokeAgentProgress = vi.fn().mockRejectedValue(new Error("Fixture lost the original revoke reply"));
  const readSavedAgentProgress = vi.fn().mockRejectedValue(new Error("Fixture could not read saved status"));
  const checkAgentProgressRevocation = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const c = { mini: { on: () => () => {} }, canPreviewTaskGraphProgress: () => true, revokeAgentProgress,
    readSavedAgentProgress, checkAgentProgressRevocation } as unknown as Controller;
  const saved = surface === "saved checkpoint";
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const click = async (label: string) => {
    const found = button(label);
    if (!found) throw new Error("Missing " + label);
    await act(async () => { found.click(); });
  };
  const check = saved ? "If you shared it, check revocation" : "Check revocation";
  try {
    await act(() => render(saved ? <SavedAgentProgress c={c} />
      : <RevokeAgentProgressAccess c={c} checkpointId={id} current={() => true}>Ready</RevokeAgentProgressAccess>, root));
    if (saved) {
      const field = root.querySelector("input")!;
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
