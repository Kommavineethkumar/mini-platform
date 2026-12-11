// @vitest-environment happy-dom
// Labs, Ask from where it asked, round forty-one: what the agent said no to on its own tab shows as a struck mark in the address
// (opening site information) and as rows in site information, with where it asked from. Shown only: no buttons change anything.
// The person answering the same request on that tab since takes it away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import type { PermissionPrompt } from "../core/prompts";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const wv = { answerPermission: vi.fn(async (..._a: unknown[]) => ({})) };

vi.mock("../state", () => ({ settings }));
vi.mock("../webview", () => ({ wv }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const { TaskMarks } = await import("./AskMarks");
const { AskWhere, TaskPermissions } = await import("./Prompts");
const W = await import("../askWhere");
const Live = await import("../live");
const { ASK_GUARD_MS } = await import("../core/prompts");

const agentTab = { id: "t1", url: "https://meet.example.com/room", private: false, agent: true };
const name = (p: string) => ({ camera: "Camera", geolocation: "Location" })[p] ?? p;

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  W.taskAnswers.value = []; W.onceAnswers.value = []; W.agentNoes.value = []; Live.sitePerms.value = {}; Live.prompts.value = [];
  wv.answerPermission.mockClear();
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

const sayNo = () => {
  W.noteAgentNo(agentTab, "https://meet.example.com", "camera", "Book the room", 1, { kind: "control", name: "Join with camera", agent: true });
  W.noteAgentNo(agentTab, "https://maps.example", "geolocation", "Book the room", 2, { kind: "frame", site: "maps.example" });
};

describe("the agent's no in the address", () => {
  it("is one struck icon per permission that opens site information", async () => {
    sayNo();
    const onOpen = vi.fn();
    await act(() => { render(h(TaskMarks, { tabId: agentTab.id, tab: agentTab, onOpen }), root); });
    const mark = root.querySelector("[data-agent-no]") as HTMLButtonElement;
    expect(mark).toBeTruthy();
    expect(mark.getAttribute("aria-label")).toBe("The agent didn't allow camera and location here. Site information");
    expect(mark.querySelectorAll(".ask-mark-p.no")).toHaveLength(2);
    mark.click();
    expect(onOpen).toHaveBeenCalledWith(mark);
  });

  it("is not drawn with the switch off or with nothing said", async () => {
    await act(() => { render(h(TaskMarks, { tabId: agentTab.id, tab: agentTab, onOpen: vi.fn() }), root); });
    expect(root.querySelector("[data-agent-no]")).toBeNull();
    sayNo();
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    await act(() => { render(h(TaskMarks, { tabId: agentTab.id, tab: agentTab, onOpen: vi.fn() }), root); });
    expect(root.querySelector("[data-agent-no]")).toBeNull();
  });
});

describe("the agent's no in site information", () => {
  it("lists each with where it asked from and who said no, and offers nothing to press", async () => {
    sayNo();
    await act(() => { render(h(TaskPermissions, { tab: agentTab, name }), root); });
    const sec = root.querySelector("[data-agent-noes]") as HTMLElement;
    expect(sec.textContent).toContain("The agent said no on this page");
    expect(sec.textContent).toContain("Camera for meet.example.com");
    expect(sec.textContent).toContain("Asked when the agent used “Join with camera”");
    expect(sec.textContent).toContain("Asked by an embedded frame from maps.example");
    expect(sec.textContent).toContain("Book the room said no while the agent drove this tab. Nothing was allowed or kept.");
    expect(sec.querySelectorAll("button")).toHaveLength(0);
  });
});

describe("the person answering the same request since", () => {
  it("takes the agent's no for it away, and leaves the others", async () => {
    sayNo();
    const prompt = { kind: "permission", requestId: "r9", wvId: "wv1", tabId: "t1", origin: "https://meet.example.com", permission: "camera", at: Date.now() } as PermissionPrompt;
    Live.queuePrompt(prompt);
    const personTab = { id: "t1", url: agentTab.url };
    await act(() => { render(h(AskWhere, { prompt, extra: 0, tab: personTab }), root); });
    await act(async () => { await new Promise((r) => setTimeout(r, ASK_GUARD_MS + 20)); });
    await act(async () => { ([...root.querySelectorAll("button")].find((b) => b.textContent === "Don't allow") as HTMLButtonElement).click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r9", false);
    expect(W.agentNoesOf("t1").map((x) => x.permission)).toEqual(["geolocation"]);
  });
});
