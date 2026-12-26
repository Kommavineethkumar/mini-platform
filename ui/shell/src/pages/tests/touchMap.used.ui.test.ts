// @vitest-environment happy-dom
// Lab "What it can touch", round eighteen: Used versus allowed. On an installed app's page the map sets what agents
// used in the last 30 days (the activity log's capability.call rows) against what the app holds: each lit tile says how
// often, a tile no agent used takes a dashed line, and a summary says it in words, including that Mini doesn't see the
// app's own use. It only shows: a press still only revokes, and nothing is ever granted.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant } from "@mini/types";
import { CapabilityMap } from "../common/CapabilityMap";
import { USE_WINDOW_DAYS, agentUse, heldLines, heldSince, opsText, touchAreas, useStateOf, useSummary, useText } from "../common/touchMap";
import { api } from "../../api/client";
import { AppSettings } from "../library/AppSettings";
import { labTouch, resetLabsForTest } from "../../state/labs";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 9, 12, 0);
const call = (action: string, at: number, result = "ok", kind = "capability.call") => ({ kind, action, at, result });

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); });

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const tile = (id: string) => must(root.querySelector<HTMLElement>(`.cmap-tile[data-cap="${id}"]`));
const grant = (id: string, capability: string, createdAt: number, decision: Grant["decision"] = "allow"): Grant =>
  ({ id, appId: "dev.test.term", capability, constraints: {}, scope: { kind: "user" }, decision, grantedBy: "request", createdAt, expiresAt: 9e15 }) as Grant;

describe("agentUse", () => {
  it("counts successful agent calls inside the window, per capability, with the operations most used first", () => {
    const u = agentUse([
      call("cap:host.fs.read", NOW - DAY),
      call("cap:host.fs.list", NOW - 2 * DAY),
      call("cap:host.fs.read", NOW - 3 * DAY),
      call("cap:host.fs.write", NOW - 4 * DAY, "error"),
      call("cap:host.fs.read", NOW - (USE_WINDOW_DAYS + 1) * DAY),
      call("cap:net.fetch.get", NOW - DAY, "ok", "action.invoke"),
      call("cap:model.chat", NOW - 5 * DAY),
    ], NOW);
    expect(u.since).toBe(NOW - USE_WINDOW_DAYS * DAY);
    expect(u.byCap).toEqual({
      "host.fs": { count: 3, last: NOW - DAY, ops: ["read", "list"] },
      model: { count: 1, last: NOW - 5 * DAY, ops: ["chat"] },
    });
    expect(u.capped).toBe(false);
  });
  it("says the counts are a floor when the read hit its limit", () => {
    expect(agentUse([call("cap:host.fs.read", NOW)], NOW, 1).capped).toBe(true);
    expect(agentUse([call("cap:host.fs.read", NOW)], NOW, 2).capped).toBe(false);
  });
  it("heldSince takes the oldest held grant and ignores denials", () => {
    expect(heldSince([grant("a", "host.fs", 50), grant("b", "host.fs", 20), grant("c", "vault", 10, "deny")])).toEqual({ "host.fs": 20 });
  });
});

describe("tile states and words", () => {
  const use = agentUse([call("cap:host.fs.read", NOW - DAY), call("cap:host.fs.read", NOW - 2 * DAY)], NOW);
  const since = { "host.fs": NOW - 90 * DAY, vault: NOW - 90 * DAY, "host.git": NOW - 3 * DAY };
  it("used, quiet (held before the window), fresh (held inside it), unknown (no grant date)", () => {
    expect(useStateOf("host.fs", use, since)).toBe("used");
    expect(useStateOf("vault", use, since)).toBe("quiet");
    expect(useStateOf("host.git", use, since)).toBe("fresh");
    expect(useStateOf("storage.kv", use, since)).toBe("unknown");
  });
  it("the tile's line", () => {
    expect(useText("host.fs", use, since, NOW)).toMatch(/^Used by an agent 2 times in 30 days, last Yesterday, /);
    expect(useText("vault", use, since, NOW)).toBe("No agent use in 30 days");
    expect(useText("host.git", use, since, NOW)).toBe("No agent use yet");
    expect(useText("host.fs", { ...use, capped: true }, since, NOW)).toMatch(/^Used by an agent at least 2 times/);
    expect(opsText(use.byCap["host.fs"])).toBe("Agents called: read");
    expect(opsText(undefined)).toBe("");
  });
  it("the summary names what agents used, what they didn't, and what Mini can't see", () => {
    const lines = heldLines(
      [{ id: "host.fs" }, { id: "vault" }, { id: "host.git" }, { id: "storage.kv" }] as never,
      [grant("a", "host.fs", since["host.fs"]), grant("b", "vault", since.vault), grant("c", "host.git", since["host.git"])],
    );
    const s = useSummary(touchAreas(lines), use, since, "Terminal Buddy");
    expect(s.used).toEqual(["Files"]);
    expect(s.quiet).toEqual(["Vault"]);
    expect(s.fresh).toEqual(["Git"]);
    expect(s.sentences).toEqual([
      "In the last 30 days, agents used Files through Terminal Buddy.",
      "Vault was allowed more than 30 days ago and no agent used it since.",
      "Git was allowed recently and no agent has used it yet.",
      "This counts what agents did. What Terminal Buddy does on its own is under Used lately, so look there before you revoke.",
    ]);
  });
  it("says so when no agent used anything, and says nothing when nothing is lit", () => {
    const none = agentUse([], NOW);
    expect(useSummary(touchAreas([{ id: "vault", on: true }]), none, { vault: NOW - 90 * DAY }, "Keys").sentences[0])
      .toBe("In the last 30 days, no agent used anything Keys can reach.");
    expect(useSummary(touchAreas([]), none, {}).sentences).toEqual([]);
  });
});

describe("the map", () => {
  const use = agentUse([call("cap:host.pty.spawn", Date.now() - 1000)], Date.now());
  const since = { "host.pty": Date.now() - 90 * DAY, vault: Date.now() - 90 * DAY };
  const lines = [{ id: "host.pty", on: true }, { id: "vault", on: true }];

  it("marks each lit tile, adds a legend key and the summary; a press on an unused tile only asks to revoke", () => {
    const onRevoke = vi.fn();
    act(() => render(h(CapabilityMap, { lines, appName: "Terminal Buddy", onRevoke, use, heldSince: since }), root));
    expect(tile("host.pty").getAttribute("data-use")).toBe("used");
    expect(tile("vault").getAttribute("data-use")).toBe("quiet");
    expect(tile("net.fetch").hasAttribute("data-use")).toBe(false);
    expect(tile("host.pty").querySelector('[data-testid="cmap-use-line"]')?.textContent).toMatch(/^Used by an agent 1 time in 30 days, last Today, /);
    expect(tile("host.pty").title).toContain("Agents called: spawn");
    expect(tile("vault").querySelector('[data-testid="cmap-use-line"]')?.textContent).toBe("No agent use in 30 days");
    expect(root.querySelector(".cmap-legend")?.textContent).toContain("No agent use in 30 days");
    const sum = must(root.querySelector('[data-testid="cmap-use"]'));
    expect(sum.textContent).toContain("Used versus allowed");
    expect(sum.textContent).toContain("agents used Terminal through Terminal Buddy");
    expect(sum.textContent).toContain("Vault was allowed more than 30 days ago");
    expect(sum.querySelector("button")).toBeNull();
    act(() => { tile("vault").click(); });
    expect(onRevoke).toHaveBeenCalledWith("vault");
  });

  it("shows nothing of it in a review, or without use data", () => {
    act(() => render(h(CapabilityMap, { lines, onToggle: () => {}, use, heldSince: since }), root));
    expect(root.querySelector('[data-testid="cmap-use"]')).toBeNull();
    expect(root.querySelector("[data-use]")).toBeNull();
    act(() => render(h(CapabilityMap, { lines, onRevoke: () => {} }), root));
    expect(root.querySelector('[data-testid="cmap-use"]')).toBeNull();
    expect(root.querySelector('[data-testid="cmap-use-line"]')).toBeNull();
  });
});

describe("the Library page", () => {
  it("reads agent use from the same activity query, marks the map, and grants nothing", async () => {
    labTouch.value = true;
    const old = Date.now() - 90 * DAY;
    const app = {
      id: "dev.test.term", version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
      manifest: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], capabilities: [{ id: "host.pty" }, { id: "vault" }], settings: [] },
      grants: [grant("g1", "host.pty", old), grant("g2", "vault", old)], settings: {},
    };
    vi.spyOn(api, "app").mockResolvedValue(app as never);
    const activity = vi.spyOn(api, "activity").mockResolvedValue([{ id: "a1", at: Date.now() - 1000, actor: { kind: "agent" }, appId: app.id, kind: "capability.call", action: "cap:host.pty.spawn", summary: "", result: "ok", detail: {} }] as never);
    const confirmInstall = vi.spyOn(api, "confirmInstall");
    const createRule = vi.spyOn(api, "createRule");
    act(() => render(h(AppSettings, { appId: app.id, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
    await flush(); await flush();
    // The same read that gives "Last used" (it runs again once the grants have loaded); no second query of its own.
    for (const c of activity.mock.calls) expect(c).toEqual([{ app: app.id, q: "capability.call", limit: 1000 }]);
    expect(tile("host.pty").getAttribute("data-use")).toBe("used");
    expect(tile("vault").getAttribute("data-use")).toBe("quiet");
    expect(root.querySelector('[data-testid="cmap-use"]')?.textContent).toContain("Vault was allowed more than 30 days ago");
    expect(confirmInstall).not.toHaveBeenCalled();
    expect(createRule).not.toHaveBeenCalled();
  });
});
