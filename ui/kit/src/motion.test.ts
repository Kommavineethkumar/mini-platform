import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMotion, getMotion, onMotion, reducedMotion, setMotion } from "./motion";

const attrs = new Map<string, string>();
const g = globalThis as any;

beforeEach(() => {
  attrs.clear();
  const mem = new Map<string, string>();
  g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  g.document = { documentElement: { setAttribute: (k: string, v: string) => void attrs.set(k, v), removeAttribute: (k: string) => void attrs.delete(k), getAttribute: (k: string) => attrs.get(k) ?? null } };
  g.matchMedia = (q: string) => ({ matches: q.includes("reduce") && g.__osReduce === true });
});
afterEach(() => { delete g.localStorage; delete g.document; delete g.matchMedia; delete g.__osReduce; });

describe("motion preference", () => {
  it("defaults to the system and follows it", () => {
    expect(getMotion()).toBe("system");
    expect(reducedMotion()).toBe(false);
    g.__osReduce = true;
    expect(reducedMotion()).toBe(true);
  });
  it("stores a choice, marks the document and overrides the system", () => {
    g.__osReduce = true;
    setMotion("full");
    expect(getMotion()).toBe("full");
    expect(attrs.get("data-motion")).toBe("full");
    expect(reducedMotion()).toBe(false);
    setMotion("reduced");
    expect(reducedMotion()).toBe(true);
    setMotion("system");
    expect(attrs.has("data-motion")).toBe(false);
  });
  it("tells listeners and ignores junk in storage", () => {
    const seen: string[] = [];
    const off = onMotion((p) => seen.push(p));
    applyMotion("reduced");
    off();
    applyMotion("full");
    expect(seen).toEqual(["reduced"]);
    g.localStorage.setItem("mini.motion", "{bad");
    expect(getMotion()).toBe("system");
  });
});
