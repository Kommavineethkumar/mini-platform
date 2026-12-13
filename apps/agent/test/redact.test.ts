import { describe, expect, it } from "vitest";
import { REDACTED, looksSecret, redactSecrets, screen } from "../src/core/memory";

describe("redactSecrets", () => {
  it("replaces every credential-looking run and counts them", () => {
    const text = "Deploy with sk-abcdefghijklmnopqrstuv and ghp_ABCDEFGHIJKLMNOPQRSTUVWX, then card 4111 1111 1111 1111.";
    const r = redactSecrets(text);
    expect(r.count).toBe(3);
    expect(r.text).not.toContain("sk-abcdefghijklmnopqrstuv");
    expect(r.text).not.toContain("ghp_");
    expect(r.text).not.toContain("4111");
    expect(r.text).toContain(`Deploy with ${REDACTED}`);
    expect(looksSecret(r.text)).toBe(false);
  });

  it("leaves ordinary text alone", () => {
    const text = "Ship the release notes on Friday; order 1234 5678 is not a card.";
    expect(redactSecrets(text)).toEqual({ text, count: 0 });
  });

  it("redacts a password assignment and a private key header", () => {
    const r = redactSecrets("password: hunter2hunter2\n-----BEGIN RSA PRIVATE KEY-----");
    expect(r.count).toBe(2);
    expect(r.text).toBe(`${REDACTED}\n${REDACTED}`);
  });
});

describe("a card or routing number however its digits are separated (round two hundred and fifteen)", () => {
  const CARDS = [
    "4242 4242 4242 4242", "4242-4242-4242-4242", "4242424242424242", "4242.4242.4242.4242", "4242/4242/4242/4242", "4242_4242_4242_4242",
    "4242 4242-4242.4242", "4242/4242 4242_4242", "4242–4242–4242–4242", "４２４２．４２４２．４２４２．４２４２", "3782.822463.10005",
  ];

  it("keeps it out of memory, even when the person types it, as one with spaces always was", () => {
    for (const v of CARDS) {
      const text = `My card is ${v}, use it for the ferry.`;
      expect(looksSecret(text), v).toBe(true);
      expect(screen(text, { typedByPerson: true }), v).toMatchObject({ ok: false, code: "credential" });
    }
    for (const text of ["Routing 021.000.021", "routing number: 021/000/021", "account 1234.5678.90", "sort code 12.34.56", "Routing 021-000-021", "account 12345678"]) {
      expect(looksSecret(text), text).toBe(true);
    }
  });

  it("redacts it from text on its way to a model, and counts it", () => {
    for (const v of CARDS) {
      const r = redactSecrets(`Pay with ${v} by Friday.`);
      expect(r.count, v).toBeGreaterThanOrEqual(1);
      expect(r.text, v).not.toContain(v);
      expect(looksSecret(r.text), v).toBe(false);
    }
    // Written with any separator but spaces and hyphens alone, the number itself is redacted, and nothing around it.
    for (const v of CARDS.filter((x) => !/^[\d -]+$/.test(x))) {
      expect(redactSecrets(`Pay with ${v} by Friday.`), v).toEqual({ text: `Pay with ${REDACTED} by Friday.`, count: 1 });
    }
    const two = redactSecrets("Cards 4242.4242.4242.4242 and 5555/5555/5555/4444, ref 12/28.");
    expect(two).toEqual({ text: `Cards ${REDACTED} and ${REDACTED}, ref 12/28.`, count: 2 });
  });

  it("leaves dates, times, phone numbers, addresses, versions and amounts alone", () => {
    for (const text of [
      "The sailing is on 10.12.2026 or 11/12/2026 at 10:30.", "Call +44 20 7946 0958 or 415-555-0132.", "The server is 192.168.1.1, then 10.0.0.1.",
      "Update to 10.0.19045.4291 and 1.2.3.4.", "The fare was EUR 4242.42.", "Files are in /2024/12/10/report.pdf.", "Card 4242.4242.4242.4241 failed.",
    ]) {
      expect(looksSecret(text), text).toBe(false);
      expect(redactSecrets(text), text).toEqual({ text, count: 0 });
    }
  });
});
