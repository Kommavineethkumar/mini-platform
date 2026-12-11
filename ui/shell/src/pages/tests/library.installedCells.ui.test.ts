// @vitest-environment happy-dom
// Lab "What it can touch", the Installed view's four cells (portal.html#touch, "Installed: revoke"): an installed app's
// Library page ends its map with What, Where, Cost and Undo, like every approval card. Undo is worked out per tile from who
// gave each grant: a yes given on a request comes back exactly from the Trust ledger, a grant from the install review does
// not, and the cell names those tiles. The cells only say; nothing on them can be pressed, and nothing is granted.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant } from "@mini/types";
import { api } from "../../api/client";
import { heldLines } from "../common/touchMap";
import { AppSettings } from "../library/AppSettings";
import { installedCells } from "../library/reviewCells";
import { labTouch, resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); });

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const grant = (id: string, capability: string, grantedBy: string, decision: Grant["decision"] = "allow"): Grant =>
  ({ id, appId: "dev.test.term", capability, constraints: {}, scope: { kind: "user" }, decision, grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;
const caps = (...ids: string[]) => ids.map((id) => ({ id }));
const cells = (asked: string[], grants: Grant[], o: { pending?: string[]; where?: string; kind?: string } = {}) =>
  installedCells({ lines: heldLines(caps(...asked) as never, grants), grants, where: o.where ?? "Just me", scopeKind: o.kind ?? "user", pending: o.pending });

describe("installedCells", () => {
  it("says a press revokes an area, where, and an Undo for 10 seconds when every grant came from a request", () => {
    const c = cells(["host.pty", "net.fetch", "storage.kv"], [grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request")]);
    expect(c.what).toEqual({ text: "Revoke an area", sub: "Press a lit tile. Now it reaches 3 areas, 2 sensitive." });
    expect(c.where).toEqual({ text: "Library · just you", sub: "A revoke takes effect at once" });
    expect(c.cost).toEqual({ text: "Free" });
    expect(c.undo).toMatchObject({ state: "undoable", text: "Undo for 10 seconds" });
  });

  it("claims no undo for grants from the install review, and names them", () => {
    const c = cells(["host.pty"], [grant("g1", "host.pty", "user")]);
    expect(c.undo.state).toBe("no");
    expect(c.undo.text).toBe("No undo here");
    expect(c.undo.sub).toBe("Terminal was allowed when it was installed, so revoking it can't be put back. It asks again when it needs it.");
  });

  it("is partly undoable when only some tiles can come back", () => {
    const c = cells(["host.pty", "net.fetch"], [grant("g1", "host.pty", "user"), grant("g2", "net.fetch", "request")]);
    expect(c.undo).toMatchObject({ state: "partly", text: "Undo for 10 seconds, not for all" });
    expect(c.undo.sub).toContain("Network can come back.");
    expect(c.undo.sub).toContain("Terminal was allowed when it was installed");
  });

  it("a tile mixing a request yes with a dev folder grant has no undo, in plain words", () => {
    const c = cells(["host.pty"], [grant("g1", "host.pty", "request"), grant("g2", "host.pty", "dev")]);
    expect(c.undo).toMatchObject({ state: "no", sub: "Revoking Terminal can't be put back here. It asks again when it needs it." });
  });

  it("only automatic access: nothing to revoke and nothing to undo", () => {
    const c = cells(["storage.kv"], []);
    expect(c.what).toEqual({ text: "Nothing to revoke", sub: "It holds only the access every app gets" });
    expect(c.where.sub).toBeUndefined();
    expect(c.undo).toMatchObject({ state: "readonly", text: "Nothing to undo", sub: "Automatic access goes only when you uninstall it" });
    expect(cells([], []).what.sub).toBe("It holds no access");
  });

  it("a denial is not something to revoke", () => {
    expect(cells(["host.pty"], [grant("g1", "host.pty", "user", "deny")]).what.text).toBe("Nothing to revoke");
  });

  it("names a revoke whose Undo is still offered, even once its tile is no longer lit", () => {
    const c = cells([], [], { pending: ["host.pty"] });
    expect(c.undo).toMatchObject({ state: "undoable", text: "Undo for 10 seconds", sub: "Terminal can still come back, from its tile or the toast" });
  });

  it("names AI token use and a shared scope", () => {
    const c = cells(["model"], [grant("g1", "model", "request")], { where: "Atlas Platform", kind: "workspace" });
    expect(c.cost).toEqual({ text: "Free", sub: "Using AI models may cost tokens" });
    expect(c.where.text).toBe("Library · everyone in Atlas Platform");
  });
});

describe("the Library page", () => {
  const app = (grants: Grant[]) => ({
    id: "dev.test.term", version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
    manifest: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], capabilities: [{ id: "host.pty" }, { id: "net.fetch" }], settings: [] },
    grants, settings: {},
  });
  const mount = async (grants: Grant[]) => {
    const load = vi.spyOn(api, "app").mockResolvedValue(app(grants) as never);
    vi.spyOn(api, "activity").mockResolvedValue([]);
    act(() => render(h(AppSettings, { appId: "dev.test.term", tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
    await flush(); await flush();
    return load;
  };
  const cell = (name: string) => root.querySelector<HTMLElement>(`[data-testid="installed-cells"] [data-cell="${name}"]`)?.textContent ?? "";

  it("with the lab off: no cells", async () => {
    await mount([grant("g1", "host.pty", "request")]);
    expect(root.querySelector('[data-testid="installed-cells"]')).toBeNull();
  });

  it("with the lab on: the four cells under the map, with nothing to press", async () => {
    labTouch.value = true;
    await mount([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "user")]);
    const dl = must(root.querySelector<HTMLElement>('[data-testid="installed-cells"]'), "installed cells");
    expect(dl.tagName).toBe("DL");
    expect(dl.getAttribute("aria-label")).toBe("Revoking here, in four cells");
    expect(must(dl.closest(".card"), "map card").querySelector('[data-testid="capability-map"]')).not.toBeNull();
    expect([...dl.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["What", "Where", "Cost", "Undo"]);
    expect(dl.querySelectorAll("button, a, input, [tabindex]").length).toBe(0);
    expect(cell("what")).toContain("Revoke an area");
    expect(cell("where")).toContain("Library · just you");
    expect(cell("undo")).toContain("Undo for 10 seconds, not for all");
    expect(cell("undo")).toContain("Network was allowed when it was installed");
  });

  it("follows a revoke from the map: the Undo cell names what can still come back, and nothing is granted", async () => {
    labTouch.value = true;
    const revokeTrust = vi.spyOn(api, "revokeTrust").mockResolvedValue({ line: {} } as never);
    const revokeGrant = vi.spyOn(api, "revokeGrant");
    const load = await mount([grant("g1", "host.pty", "request")]);
    load.mockResolvedValue(app([]) as never);
    await act(async () => { must(root.querySelector<HTMLElement>('.cmap-tile[data-cap="host.pty"]'), "Terminal tile").click(); });
    await flush(); await flush();
    expect(revokeTrust).toHaveBeenCalledWith("grant:g1");
    expect(revokeGrant).not.toHaveBeenCalled();
    expect(cell("what")).toContain("Nothing to revoke");
    expect(cell("undo")).toContain("Terminal can still come back, from its tile or the toast");
  });
});
