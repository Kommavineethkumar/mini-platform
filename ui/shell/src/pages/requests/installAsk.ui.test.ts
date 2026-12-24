// @vitest-environment happy-dom
// The Requests page on an install request the host raised for a bundled app ("Platform tools"): what the app would be allowed
// to do is on the page before Allow, in the install review's words, with the sensitive lines in sight and marked in words. A
// detail of the wrong shape shows the plain request and never throws, and other kinds are as they were.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../../api/client";
import { must } from "../../testSupport";
import { RequestsPage } from "./index";
import { bundledNote } from "./logic";
import { PLATFORM_TOOLS_DETAIL, WORKSPACE } from "./installAsk.fixture";

const req = (id: string, o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "install", appId: "dev.mini.platform", actor: { kind: "system" }, summary: "Add Platform tools to Mini", detail: PLATFORM_TOOLS_DETAIL,
  risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 30 * 24 * 60 * 60_000, routedTo: "user", ...o,
});

let root: HTMLElement;
let list: ApprovalRequest[] = [];
beforeEach(() => {
  list = [req("offer")];
  vi.spyOn(api, "requests").mockImplementation(async () => list);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (id: string) => { act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {}, params: { id } }), root); }); await flush(); };
const texts = (sel: string, el: Element = root) => [...el.querySelectorAll(sel)].map((x) => x.textContent ?? "");
const buttons = () => texts("button").filter((t) => /allow/i.test(t));

describe("an install request for a bundled app on the Requests page", () => {
  it("shows what Platform tools will be allowed to do before Allow, sensitive lines first and marked", async () => {
    await mount("offer");
    expect(texts("h2")).toEqual(["Add Platform tools to Mini"]);
    expect(root.textContent).toContain(PLATFORM_TOOLS_DETAIL.description);
    expect(texts(".req-install-note")).toEqual([bundledNote("Platform tools")]);

    const front = [...must(root.querySelector("ul.req-perms")).querySelectorAll("li.req-perm")];
    expect(front.map((li) => li.textContent)).toEqual([
      "NetworkSensitiveSend and receive data with any websiteWhy: Fetch the web addresses an agent asks for. Private network addresses are refused, and you can be asked before each request",
      "Run programsSensitiveRun programs on this computer: git, node, npm and 14 moreWhy: Run a program from this fixed list in your workspace folder when an agent asks, with no shell, bounded output and a timeout",
      `Git (read and change)SensitiveSee and change (stage, commit, worktrees, fetch and push) git repositories in ${WORKSPACE}Why: Show what changed in your workspace's git repository and commit when you ask`,
      "Activity logSensitiveRead the activity logWhy: Let an agent check what already happened before it repeats work",
    ]);
    expect(front.every((li) => li.hasAttribute("data-sensitive"))).toBe(true);

    // The other lines are one disclosure away (closed, in the page), none of them sensitive.
    const more = must(root.querySelector<HTMLDetailsElement>("details.req-perms-more"));
    expect(more.open).toBe(false);
    expect(must(more.querySelector("summary")).textContent).toBe("5 more permissions");
    const rest = [...more.querySelectorAll("li.req-perm")];
    expect(rest.map((li) => must(li.querySelector("span")).nextElementSibling?.firstElementChild?.textContent)).toEqual(["Notifications", "Its own storage", "AI models", "Schedule", "Shorten or translate text"]);
    expect(rest.some((li) => li.hasAttribute("data-sensitive") || /Sensitive/.test(li.textContent ?? ""))).toBe(false);

    // No raw rows or codes in sight: the checksum and ids sit under Technical details, and the reason code is nowhere.
    const tech = must(root.querySelector<HTMLDetailsElement>("details.req-install-tech"));
    expect(tech.open).toBe(false);
    expect(must(tech.querySelector("summary")).textContent).toBe("Technical details");
    expect(root.textContent).not.toContain("bundled_addition");
    expect(root.textContent).not.toContain("net.fetch");
    // No new buttons: the same two decisions, Allow the only primary one.
    expect(buttons()).toEqual(["Don't allow", "Allow"]);
  });

  it("shows the plain request, and does not throw, for a detail of the wrong shape", async () => {
    list = [
      req("a", { detail: { app: { name: "Odd", version: "1" }, capabilities: "everything" } }),
      req("b", { detail: { capabilities: [null, 4, "x", { nope: true }], reason: "bundled_addition" } }),
      req("c", { detail: null as unknown as Record<string, unknown> }),
    ];
    for (const id of ["a", "b", "c"]) {
      await mount(id);
      expect(texts("h2")).toEqual(["Add Platform tools to Mini"]);
      expect(root.querySelector(".req-perm, .req-perms-more, .req-install-note, .req-install-tech")).toBeNull();
      expect(buttons()).toEqual(["Don't allow", "Allow"]);
      act(() => { render(null, root); });
    }
  });

  it("leaves other kinds as they were, even when they carry the same detail", async () => {
    list = [req("u", { kind: "update" }), req("x", { kind: "action", action: "notes.delete.v1", actor: { kind: "app", appId: "dev.mini.notes" }, summary: "Delete a note", detail: { input: { id: "n_42" }, capabilities: [{ id: "host.pty" }] } })];
    for (const id of ["u", "x"]) {
      await mount(id);
      expect(root.querySelector(".req-perm, .req-install-note, .req-install-tech")).toBeNull();
      expect(texts("dt, .kv-k, [class*=kv]").join(" ") + root.textContent).toContain("Capabilities");
      act(() => { render(null, root); });
    }
  });
});
