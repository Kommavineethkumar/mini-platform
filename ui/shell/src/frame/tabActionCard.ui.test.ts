// @vitest-environment happy-dom
// The review dialog for an action on the person's own tabs (Browser: tidy tabs into groups) names no site, because it is not
// about one: its Where reads "Browser · your open tabs" and is not drawn as a missing value, and the action's id is never a line
// of the dialog (the Activity page still lists it).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";
import { pendingRequests, reviewRequestId } from "../state/store";
import { cardFor } from "../state/trustModel";
import { RequestReview } from "./Overlays";

const req = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_tabs", kind: "action", actor: { kind: "app", appId: "dev.mini.agent" } as ApprovalRequest["actor"], summary: "Tidy tabs into groups",
  risk: "low", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
  action: "browser.tabs.group.v1", task: "t1", detail: { appName: "Browser", actionTitle: "Tidy tabs into groups" }, ...o,
});

describe("an action on the person's own tabs", () => {
  it("is placed in the open tabs, not at a site that is missing", () => {
    const c = cardFor(req());
    expect(c.where.text).toBe("Browser · your open tabs");
    expect(c.where.unknown).toBeFalsy();
  });

  it("still says a page action has no site shown when the host named none", () => {
    expect(cardFor(req({ action: "browser.click.v1" })).where.text).toBe("Browser · site not shown");
  });

  describe("in the review dialog", () => {
    let root: HTMLElement;
    beforeEach(() => {
      vi.spyOn(api, "decide").mockImplementation((async () => ({})) as never);
      vi.spyOn(api, "requests").mockImplementation(async () => pendingRequests.value);
      root = document.createElement("div"); document.body.appendChild(root);
    });
    afterEach(() => {
      act(() => { render(null, root); }); root.remove();
      pendingRequests.value = []; reviewRequestId.value = null;
      vi.restoreAllMocks();
    });

    it("shows no site-not-shown and no action id", () => {
      const r = req();
      pendingRequests.value = [r]; reviewRequestId.value = r.id;
      act(() => { render(h(RequestReview, { id: r.id }), root); });
      const text = document.body.textContent ?? "";
      expect(text).toContain("Browser · your open tabs");
      expect(text).not.toContain("site not shown");
      expect(text).not.toContain("browser.tabs.group.v1");
    });

    it("is not called Open site and is not undone by closing a tab", () => {
      const r = req();
      pendingRequests.value = [r]; reviewRequestId.value = r.id;
      act(() => { render(h(RequestReview, { id: r.id }), root); });
      const text = document.body.textContent ?? "";
      expect(text).toContain("Your tabs · asked by");
      expect(text).not.toContain("Open site");
      expect(text).not.toContain("Close the tab");
      expect(text).toContain("Ungroup by hand");
    });
  });
});
