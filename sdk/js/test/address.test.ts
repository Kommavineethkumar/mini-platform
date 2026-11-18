// Addresses (docs/design/company-and-federation.md § Foundation): the same cases as crates/mini-portal/src/model.rs, plus
// properties over generated addresses.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  addressHost, addressOwner, addressParts, botAddress, formatAddress, isBotAddress, isLocalAddress, parseAddress, userAddress,
  type Address, type AddressParts,
} from "@mini/types";

type Valid = { address: string; kind: "user" | "bot"; owner: string; bot?: string; host: string | null };
const doc = JSON.parse(readFileSync(new URL("../contract/address.cases.json", import.meta.url), "utf8")) as { valid: Valid[]; invalid: string[] };

describe("address cases shared with the portal", () => {
  it.each(doc.valid)("$address parses", (c) => {
    const a = parseAddress(c.address)!;
    expect(a).toBe(c.address);
    expect(addressOwner(a)).toBe(c.owner);
    expect(addressHost(a)).toBe(c.host);
    expect(isLocalAddress(a)).toBe(c.host === null);
    expect(isBotAddress(a)).toBe(c.kind === "bot");
    const p = addressParts(a)!;
    expect(p.kind).toBe(c.kind);
    if (p.kind === "bot") expect(p.bot).toBe(c.bot);
    expect(formatAddress(p)).toBe(c.address);
  });
  it.each(doc.invalid.map((s) => [JSON.stringify(s), s]))("%s does not parse", (_, s) => {
    expect(parseAddress(s)).toBeNull();
    expect(addressParts(s)).toBeNull();
  });
  it("only parses strings", () => {
    for (const x of [null, undefined, 1, {}, ["user:a"]]) expect(parseAddress(x)).toBeNull();
  });
});

/** xorshift: many shapes, the same ones every run. */
function gen(seed: number) {
  let s = seed >>> 0 || 1;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
  const pick = (alphabet: string, min: number, max: number) => {
    const n = min + (next() % (max - min + 1));
    return Array.from({ length: n }, () => alphabet[next() % alphabet.length]).join("");
  };
  const id = () => pick("ABCxyz019_.-", 1, 20);
  const host = (): string | null => {
    if (next() % 3 === 0) return null;
    const labels = Array.from({ length: 1 + (next() % 3) }, () => `a${pick("abc-9", 0, 5)}0`);
    return labels.join(".") + (next() % 2 ? `:${1 + (next() % 65535)}` : "");
  };
  const parts = (): AddressParts => {
    const h = host();
    return next() % 2 ? { kind: "user", id: id(), host: h } : { kind: "bot", owner: id(), bot: id(), host: h };
  };
  return { id, host, parts };
}

describe("address properties", () => {
  it("every address round trips through its wire form", () => {
    const g = gen(0x9e3779b9);
    for (let i = 0; i < 5000; i++) {
      const p = g.parts();
      const a = formatAddress(p);
      expect(a, JSON.stringify(p)).not.toBeNull();
      expect(addressParts(a)).toEqual(p);
      expect(isLocalAddress(a!)).toBe(!a!.includes("@"));
    }
  });
  it("a bot on another portal is never local and never one of mine", () => {
    const g = gen(0x2545f491);
    for (let i = 0; i < 5000; i++) {
      const me = g.id(), host = g.host();
      if (!host) continue;
      const a = parseAddress(`bot:${me}/${g.id()}@${host}`) as Address;
      expect(isLocalAddress(a)).toBe(false);
      expect(addressOwner(a)).not.toBe(me);
      expect(addressOwner(a)).toBe(`${me}@${host}`);
    }
  });
  it("builds local addresses and refuses ids that cannot be one", () => {
    expect(userAddress("usr_1")).toBe("user:usr_1");
    expect(botAddress("usr_1", "cnv_2")).toBe("bot:usr_1/cnv_2");
    expect(userAddress("a@b")).toBeNull();
    expect(botAddress("usr_1", "a/b")).toBeNull();
    expect(botAddress("", "b")).toBeNull();
  });
});
