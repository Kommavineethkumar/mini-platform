// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as MINI from "@mini/types/appIds";
import { api, HostError } from "../api/client";
import {
  copySkillRequest,
  fromSkillCopyFrame,
  readCopySkillMessage,
  sanitizeSkillDescription,
  sanitizeSkillName,
  SKILL_COPY_MESSAGE,
  SKILL_COPY_RESULT,
} from "../state/skillCopy";
import { apps, layout, toasts } from "../state/store";
import { CopySkillToPersonal } from "./CopySkillToPersonal";

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };

const appRow = (id: string, enabled = true) => ({
  id,
  enabled,
  source: "local",
  scope: { kind: "user" },
  manifest: { name: id, publisher: { id: "mini", name: "Mini" }, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: id, slots: ["pane"] }], actions: [] },
}) as never;

let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  apps.value = [appRow(MINI.agent), appRow(MINI.portal), appRow("com.other.app")];
  layout.value = { mode: 1, items: [] };
  toasts.value = [];
  copySkillRequest.value = null;
});

afterEach(() => {
  act(() => { copySkillRequest.value = null; render(null, root); });
  root.remove();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  apps.value = [];
  layout.value = { mode: 1, items: [] };
  toasts.value = [];
});

describe("skillCopy message validation & frame trust", () => {
  it("sanitises names and descriptions and rejects malformed or oversized payloads", () => {
    expect(sanitizeSkillName("Release Notes!!")).toBe("release-notes");
    expect(sanitizeSkillDescription('  "Hello: world #tag"  ')).toBe("Hello - world tag");
    expect(readCopySkillMessage({ type: SKILL_COPY_MESSAGE, name: "Weekly Digest", description: "Summarise: updates", body: "1. Read.\n2. Write." })).toEqual({
      name: "weekly-digest",
      description: "Summarise - updates",
      body: "1. Read.\n2. Write.",
    });
    expect(readCopySkillMessage({ type: SKILL_COPY_MESSAGE, name: "empty", body: "   " })).toBeNull();
    expect(readCopySkillMessage({ type: SKILL_COPY_MESSAGE, name: "huge", body: "x".repeat(70 * 1024) })).toBeNull();
    expect(readCopySkillMessage({ type: "other", name: "x", body: "y" })).toBeNull();
  });

  it("only trusts active iframes for enabled first-party Agent or Portal panes", () => {
    expect(MINI.agent).toBe("dev.mini.agent");
    expect(MINI.portal).toBe("dev.mini.portal");

    const agentFrame = document.createElement("iframe");
    agentFrame.dataset.item = "item-agent";
    const portalFrame = document.createElement("iframe");
    portalFrame.dataset.item = "item-portal";
    const otherFrame = document.createElement("iframe");
    otherFrame.dataset.item = "item-other";
    document.body.append(agentFrame, portalFrame, otherFrame);

    const agentWin = {} as Window;
    const portalWin = {} as Window;
    const otherWin = {} as Window;
    Object.defineProperty(agentFrame, "contentWindow", { value: agentWin });
    Object.defineProperty(portalFrame, "contentWindow", { value: portalWin });
    Object.defineProperty(otherFrame, "contentWindow", { value: otherWin });

    layout.value = {
      mode: 1,
      items: [
        { id: "item-agent", appId: MINI.agent, viewId: "main" },
        { id: "item-portal", appId: MINI.portal, viewId: "main" },
        { id: "item-other", appId: "com.other.app", viewId: "main" },
      ],
    } as never;

    expect(fromSkillCopyFrame(agentWin)).toBe(true);
    expect(fromSkillCopyFrame(portalWin)).toBe(true);
    expect(fromSkillCopyFrame(otherWin)).toBe(false);
    expect(fromSkillCopyFrame({} as Window)).toBe(false);

    // Disabled Agent cannot trigger the dialog either.
    apps.value = [appRow(MINI.agent, false), appRow(MINI.portal, true)];
    expect(fromSkillCopyFrame(agentWin)).toBe(false);
    expect(fromSkillCopyFrame(portalWin)).toBe(true);
  });
});

describe("CopySkillToPersonal dialog", () => {
  it("saves via POST /api/v1/skills/personal, replies to originating frame, and toasts", async () => {
    const saveSpy = vi.spyOn(api, "savePersonalSkill").mockResolvedValue({
      id: "profile:team-triage",
      name: "team-triage",
      description: "Triage incoming bugs",
      source: "profile",
      bytes: 120,
      hash: "abc123",
    });
    const replyTarget = { postMessage: vi.fn() } as unknown as Window;
    const req = {
      name: "team-triage",
      description: "Triage incoming bugs",
      body: "1. Check priority.\n2. Assign owner.",
      from: "Acme · Org",
      source: replyTarget,
    };
    copySkillRequest.value = req;
    act(() => { render(h(CopySkillToPersonal, { request: req }), root); });
    await settle();

    expect(document.body.textContent).toContain("Copy team skill to Personal");
    expect(document.body.textContent).toContain("Acme · Org");

    const confirm = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Copy to Personal");
    expect(confirm).toBeTruthy();
    await act(async () => { confirm!.click(); });
    await settle();

    expect(saveSpy).toHaveBeenCalledWith({
      name: "team-triage",
      description: "Triage incoming bugs",
      body: "1. Check priority.\n2. Assign owner.",
    });
    expect(replyTarget.postMessage).toHaveBeenCalledWith(
      { type: SKILL_COPY_RESULT, ok: true, id: "profile:team-triage", name: "team-triage", hash: "abc123" },
      "*",
    );
    expect(copySkillRequest.value).toBeNull();
    expect(toasts.value.some((t) => t.text.includes("Copied /team-triage"))).toBe(true);
  });

  it("shows an inline conflict error on name_taken so the person can rename and retry", async () => {
    const saveSpy = vi.spyOn(api, "savePersonalSkill")
      .mockRejectedValueOnce(new HostError(409, { code: "conflict", message: "Taken", detail: { reason: "name_taken" } }))
      .mockResolvedValueOnce({ id: "profile:team-triage-2", name: "team-triage-2", description: "Triage", source: "profile", bytes: 90, hash: "def456" });

    const req = { name: "team-triage", description: "Triage", body: "1. Step one." };
    copySkillRequest.value = req;
    act(() => { render(h(CopySkillToPersonal, { request: req }), root); });
    await settle();

    const confirm = () => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Copy to Personal")!;
    await act(async () => { confirm().click(); });
    await settle();

    expect(document.body.textContent).toContain("You already have a personal skill called /team-triage");
    expect(copySkillRequest.value).not.toBeNull();

    const nameInput = document.querySelector<HTMLInputElement>("input");
    expect(nameInput).toBeTruthy();
    await act(async () => {
      nameInput!.value = "team-triage-2";
      nameInput!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { confirm().click(); });
    await settle();

    expect(saveSpy).toHaveBeenCalledTimes(2);
    expect(copySkillRequest.value).toBeNull();
  });

  it("says that a description is too long, and cuts nothing off", async () => {
    const saveSpy = vi.spyOn(api, "savePersonalSkill");
    const req = { name: "team-triage", description: "Triage", body: "1. Step one." };
    copySkillRequest.value = req;
    act(() => { render(h(CopySkillToPersonal, { request: req }), root); });
    await settle();
    const what = document.querySelectorAll<HTMLInputElement>("input")[1];
    if (!what) throw new Error("There is no box for what it does");
    await act(async () => { what.value = "x".repeat(301); what.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Copy to Personal")?.click(); });
    await settle();
    expect(document.body.textContent).toContain("What it does can be at most 300 characters.");
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it("shows a clear message when refused from a remote session", async () => {
    vi.spyOn(api, "savePersonalSkill").mockRejectedValueOnce(
      new HostError(403, { code: "forbidden", message: "Remote", detail: { reason: "remote_session" } }),
    );
    const req = { name: "team-triage", description: "Triage", body: "1. Step one." };
    copySkillRequest.value = req;
    act(() => { render(h(CopySkillToPersonal, { request: req }), root); });
    await settle();

    const confirm = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Copy to Personal")!;
    await act(async () => { confirm.click(); });
    await settle();

    expect(document.body.textContent).toContain("only be saved on the computer itself");
    expect(copySkillRequest.value).not.toBeNull();
  });
});
