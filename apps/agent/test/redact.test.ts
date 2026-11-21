import { describe, expect, it } from "vitest";
import { REDACTED, looksSecret, redactSecrets } from "../src/core/memory";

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
