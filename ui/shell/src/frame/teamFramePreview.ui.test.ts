// @vitest-environment happy-dom
import type { AccountNode } from "@mini/types";
import { createHash, webcrypto } from "node:crypto";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeTeamFrameLink } from "../state/teamFrameLink";
import { TeamFramePreview, type TeamFrameDetails, type TeamFramePreviewReader } from "./TeamFramePreview";

const PORTAL = "https://collab.example.invalid/mini";
const account = "recipient", org = `org_${"a".repeat(32)}`, workspace = `ws_${"b".repeat(32)}`;
const project = `prj_${"c".repeat(32)}`, decoy = `prj_${"d".repeat(32)}`;
const frame = "author:1", otherFrame = "author:2";
const context = { account, org, workspace: `${account}/${workspace}`, project };
const fingerprint = createHash("sha256").update(`mini.team-frame.portal-base.v1\0${PORTAL}`).digest("hex");
function target(frameId = frame) {
  const link = encodeTeamFrameLink({ portalFingerprint: fingerprint, orgId: org, workspaceId: workspace, projectId: project, frameId });
  if (!link) throw new Error("Invalid fixture frame link");
  return link;
}
const receipt = { project: { id: project, orgId: org, workspaceId: workspace } };
const actor: AccountNode = { id: account, status: "online", portalUrl: PORTAL, user: { id: "reviewer", name: "Reviewer", email: "reviewer@example.invalid" },
  orgs: [{ id: org, name: "Team", role: "member", workspaces: [{ id: context.workspace, portalId: workspace, name: "Workspace", role: "member",
    projects: [{ id: decoy, name: "Same project title", role: "member" }, { id: project, name: "Same project title", role: "member" }] }] }] };

function result(text = "Agreed design", frameId = frame, revision = 7): TeamFrameDetails {
  return { context, text, frameId, revision };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const fixtureReader = () => ({
  currentAccounts: vi.fn<TeamFramePreviewReader["currentAccounts"]>(async () => [actor]),
  readProject: vi.fn<TeamFramePreviewReader["readProject"]>(async () => receipt),
  readFrame: vi.fn<TeamFramePreviewReader["readFrame"]>(async () => result()),
});

let root: HTMLElement;
const calledClose = vi.fn();
const view = (reader: TeamFramePreviewReader, selection: { revision: number; text: string } | null = { revision: 1, text: target() }, activeAccount = account) =>
  act(() => render(h(TeamFramePreview, { reader, selection, activeAccount, onClose: calledClose }), root));
const press = (name: string) => {
  const button = Array.from(root.querySelectorAll("button")).find(node => node.textContent?.trim() === name);
  if (!button) throw new Error(`Missing preview action: ${name}`);
  act(() => button.click());
};

beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("A presentation must not make a real request."); }));
});
afterEach(() => {
  act(() => render(null, root));
  expect(fetch).not.toHaveBeenCalled();
  root.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("staged, read-only shared Canvas frame presentation", () => {
  it.each([null, { revision: 1, text: "mini://open?app=dev.mini.canvas&view=main&go=author:1" }, { revision: -1, text: target() }])(
    "does not mount for missing or invalid input", selection => {
      const reader = fixtureReader();
      view(reader, selection);
      expect(root.textContent).toBe("");
      expect(reader.currentAccounts).not.toHaveBeenCalled();
    },
  );

  it("waits for explicit selection and reads the exact committed frame once for the active recipient", async () => {
    const reader = fixtureReader();
    const pending = deferred<TeamFrameDetails | null>();
    reader.readFrame.mockReturnValueOnce(pending.promise);
    view(reader);
    expect(root.querySelector("section")?.getAttribute("aria-labelledby")).toBe(root.querySelector("h3")?.id);
    expect(reader.currentAccounts).not.toHaveBeenCalled();
    expect(root.textContent).not.toContain(target());
    press("Preview shared frame");
    press("Preview shared frame");
    await vi.waitFor(() => expect(reader.readFrame).toHaveBeenCalledTimes(1));
    const signal = reader.currentAccounts.mock.calls[0][0];
    expect(reader.currentAccounts).toHaveBeenCalledTimes(1);
    expect(reader.readProject).toHaveBeenCalledTimes(1);
    expect(reader.readProject).toHaveBeenCalledWith(account, project, signal);
    expect(reader.readFrame).toHaveBeenCalledWith(context, frame, signal);
    expect(root.querySelector('[role="status"]')?.textContent).toMatch(/reading/i);
    await act(async () => { pending.resolve(result()); });
    await vi.waitFor(() => expect(root.textContent).toContain("Agreed design"));
    expect(root.querySelector("iframe, a, [contenteditable], textarea")).toBeNull();
  });

  it("refuses wrong or unavailable authority without reaching the frame reader", async () => {
    const reader = fixtureReader();
    view(reader, { revision: 1, text: target() }, "other-local-account");
    press("Preview shared frame");
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
    expect(reader.readProject).not.toHaveBeenCalled();
    expect(reader.readFrame).not.toHaveBeenCalled();
    expect(root.textContent).not.toContain(account);
  });

  it("waits for fresh project authorization and does not use a same-named receipt for a different project", async () => {
    const reader = fixtureReader();
    const pending = deferred<unknown>();
    reader.readProject.mockReturnValueOnce(pending.promise);
    view(reader);
    press("Preview shared frame");
    await vi.waitFor(() => expect(reader.readProject).toHaveBeenCalledTimes(1));
    expect(reader.readFrame).not.toHaveBeenCalled();
    await act(async () => { pending.resolve({ project: { ...receipt.project, id: decoy } }); });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
    expect(reader.readFrame).not.toHaveBeenCalled();
  });

  it("shows generic unavailable state for an interrupted response and retries only on another explicit selection", async () => {
    const reader = fixtureReader();
    reader.readFrame.mockRejectedValueOnce(new Error("example.invalid private-body"));
    view(reader);
    press("Preview shared frame");
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
    expect(root.textContent).not.toContain("private-body");
    expect(reader.readFrame).toHaveBeenCalledTimes(1);
    press("Try again");
    await vi.waitFor(() => expect(root.textContent).toContain("Agreed design"));
    expect(reader.readFrame).toHaveBeenCalledTimes(2);
    expect(reader.readProject).toHaveBeenCalledTimes(2);
    expect(reader.readFrame.mock.calls[0][2]).not.toBe(reader.readFrame.mock.calls[1][2]);
  });

  it.each([
    result("Same-title decoy", otherFrame),
    { ...result("Wrong project"), context: { ...context, project: decoy } },
    result("Not committed", frame, 0),
  ])("does not show a mismatched or uncommitted frame", async details => {
    const reader = fixtureReader();
    reader.readFrame.mockResolvedValueOnce(details);
    view(reader);
    press("Preview shared frame");
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
    expect(root.textContent).not.toContain(details.text);
  });

  it("keeps line breaks and stops before a split emoji at the input limit", async () => {
    const reader = fixtureReader();
    const visible = "A\tB\nC";
    reader.readFrame.mockResolvedValueOnce(result(`${visible}${"\u0001".repeat(1001 - visible.length)}😀`));
    view(reader);
    press("Preview shared frame");
    await vi.waitFor(() => expect(root.querySelector('[dir="auto"]')?.textContent).toBe(visible));
  });

  it("renders bounded plain text, not markup or links", async () => {
    const reader = fixtureReader();
    const plain = "<img src='https://external.example.invalid/pixel'>\u202e";
    reader.readFrame.mockResolvedValueOnce(result(plain + "😀".repeat(510)));
    view(reader);
    press("Preview shared frame");
    await vi.waitFor(() => expect(root.querySelector('[dir="auto"]')).not.toBeNull());
    const text = root.querySelector('[dir="auto"]')?.textContent ?? "";
    expect(root.querySelector("img, a")).toBeNull();
    expect(text.startsWith(plain.slice(0, -1))).toBe(true);
    expect(text.includes("\u202e")).toBe(false);
    expect(Array.from(text)).toHaveLength(500);
    expect(text.endsWith("😀")).toBe(true);
  });

  it("cancels when closed before a project receipt and does not start reading a frame", async () => {
    const reader = fixtureReader();
    const pending = deferred<unknown>();
    reader.readProject.mockReturnValueOnce(pending.promise);
    view(reader);
    press("Preview shared frame");
    await vi.waitFor(() => expect(reader.readProject).toHaveBeenCalledTimes(1));
    press("Close preview");
    expect(calledClose).toHaveBeenCalledOnce();
    expect(reader.readProject.mock.calls[0][2].aborted).toBe(true);
    await act(async () => { pending.resolve(receipt); });
    expect(reader.readFrame).not.toHaveBeenCalled();
    expect(root.textContent).toBe("");
  });

  it("replacing the exact same link with a newer selection revision clears and cancels the old result", async () => {
    const reader = fixtureReader();
    const old = deferred<TeamFrameDetails | null>();
    const fresh = deferred<TeamFrameDetails | null>();
    reader.readFrame.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    view(reader);
    press("Preview shared frame");
    await vi.waitFor(() => expect(reader.readFrame).toHaveBeenCalledTimes(1));
    view(reader, { revision: 2, text: target() });
    expect(reader.readFrame.mock.calls[0][2].aborted).toBe(true);
    expect(reader.readFrame).toHaveBeenCalledTimes(1);
    press("Preview shared frame");
    await vi.waitFor(() => expect(reader.readFrame).toHaveBeenCalledTimes(2));
    await act(async () => { fresh.resolve(result("Current response", frame, 10)); });
    await vi.waitFor(() => expect(root.textContent).toContain("Current response"));
    await act(async () => { old.resolve(result("Stale response")); });
    expect(root.textContent).toContain("Current response");
    expect(root.textContent).not.toContain("Stale response");
  });

  it("drops a pending response when the parent removes the selection (including a lock)", async () => {
    const reader = fixtureReader();
    const pending = deferred<TeamFrameDetails | null>();
    reader.readFrame.mockReturnValueOnce(pending.promise);
    view(reader);
    press("Preview shared frame");
    await vi.waitFor(() => expect(reader.readFrame).toHaveBeenCalledTimes(1));
    view(reader, null);
    expect(reader.readFrame.mock.calls[0][2].aborted).toBe(true);
    await act(async () => { pending.resolve(result()); });
    expect(root.textContent).toBe("");
    expect(calledClose).not.toHaveBeenCalled();
  });
});
