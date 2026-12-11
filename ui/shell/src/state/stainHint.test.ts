// Labs Stain outside the approval card: the hint's words (trustModel `stainHint`, `requestStainHint`) and the glance model's
// `stain` on a request row (glanceModel), which the menu bar popover and the notch island draw.
import { describe, expect, it } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import { STAIN_HINT_SITE_MAX, requestStainHint, stainHint, type CardStain } from "./trustModel";
import { buildGlance, type GlanceInput } from "./glanceModel";

const RAW = "refunds@claims.example";
const value = (from: string[], v = RAW) => ({ kind: "address" as const, value: v, at: "to", from });
const st = (over: Partial<CardStain> = {}): CardStain => ({ from: ["shop.example"], to: "mail.example", values: [value(["shop.example"])], ...over });
const req = (id: string, detail: unknown, over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } as never, appId: "dev.mini.agent", summary: `Send ${id}`,
  detail, risk: "medium", status: "pending", limits: null, createdAt: 1000, expiresAt: 9000, routedTo: "user", ...over,
});
const stained = (id: string, values = [value(["shop.example"])]) => req(id, { input: { to: RAW }, stain: { from: ["shop.example"], foundBy: "host", values } });

describe("the Stain hint", () => {
  it("names the site a value came from, never the value, only with the lab on and values listed", () => {
    expect(stainHint(st(), true)).toBe("Carries a value from shop.example");
    expect(stainHint(st(), false)).toBeUndefined();
    expect(stainHint(st({ values: undefined }), true)).toBeUndefined();
    expect(stainHint(st({ values: [] }), true)).toBeUndefined();
    expect(stainHint(undefined, true)).toBeUndefined();
    expect(stainHint(st(), true)).not.toContain(RAW);
  });

  it("counts the values, the ones past the list too, and the other sites", () => {
    const two = st({ values: [value(["shop.example"]), value(["shop.example", "pay.example"], "4242")], more: 3 });
    expect(stainHint(two, true)).toBe("Carries 5 values from shop.example and 1 more site");
    const three = st({ values: [value(["a.example"]), value(["b.example"]), value(["c.example"])] });
    expect(stainHint(three, true)).toBe("Carries 3 values from a.example and 2 more sites");
  });

  it("keeps a long site's own end, inside the surface's limit", () => {
    const long = `${"x".repeat(60)}.claims-desk.example`;
    const hint = stainHint(st({ values: [value([long])] }), true) ?? "";
    const site = hint.replace("Carries a value from ", "");
    expect([...site].length).toBe(STAIN_HINT_SITE_MAX);
    expect(site.startsWith("…")).toBe(true);
    expect(site.endsWith("claims-desk.example")).toBe(true);
    expect(stainHint(st({ values: [value([long])] }), true, 12)).toBe("Carries a value from …esk.example");
  });

  it("reads a request's stain as the card does, and ignores one of another shape", () => {
    expect(requestStainHint(stained("a"), true)).toBe("Carries a value from shop.example");
    expect(requestStainHint(stained("a"), false)).toBeUndefined();
    // An agent-declared stain names no values: no hint.
    expect(requestStainHint(req("b", { stain: { from: ["shop.example"] } }), true)).toBeUndefined();
    // A malformed values list is dropped whole, as the card drops it.
    expect(requestStainHint(req("c", { stain: { from: ["shop.example"], values: [{ kind: "url", value: RAW, at: "to", from: ["shop.example"] }] } }), true)).toBeUndefined();
    expect(requestStainHint(req("d", null), true)).toBeUndefined();
  });
});

describe("the glance model's Stain hint", () => {
  const input = (over: Partial<GlanceInput> = {}): GlanceInput => ({
    audience: "open", requests: [stained("s"), req("plain", { input: {} })], activities: [], status: [], widgets: [], actions: [],
    nameOf: () => "Agent", ...over,
  });

  it("is on a stained row only with the lab on, and leaks no value", () => {
    const on = buildGlance(input({ stainLab: true }));
    expect(on.requests.find((r) => r.id === "s")?.stain).toBe("Carries a value from shop.example");
    expect(on.requests.find((r) => r.id === "plain")?.stain).toBeUndefined();
    expect(JSON.stringify(on)).not.toContain(RAW);
    const off = buildGlance(input({ stainLab: false }));
    expect(off.requests.every((r) => r.stain === undefined)).toBe(true);
    expect(buildGlance(input()).requests.every((r) => r.stain === undefined)).toBe(true);
  });

  it("changes nothing a row offers, and is never shown while presenting or locked", () => {
    const on = buildGlance(input({ stainLab: true })), off = buildGlance(input());
    const strip = (m: typeof on) => m.requests.map(({ stain: _s, ...rest }) => rest);
    expect(strip(on)).toEqual(strip(off));
    expect(on.requests.find((r) => r.id === "s")?.inPlace).toBe(false);
    expect(buildGlance(input({ stainLab: true, audience: "presenting" })).requests.every((r) => !r.stain && r.hidden)).toBe(true);
    expect(buildGlance(input({ stainLab: true, audience: "locked" })).requests).toEqual([]);
  });
});
