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

  const mix = (n: number) => "a1B2c3D4e5F6g7H8".repeat(8).slice(0, n);
  it("takes a whole private key out, not only its first line, also one that was cut before its end", () => {
    const of = (word: string, kind = "RSA PRIVATE") => `-----${word} ${kind} ${"KEY"}-----`, rows = [`MII${mix(61)}`, mix(64)];
    for (const [key, text] of [
      ["whole", [of("BEGIN"), ...rows, of("END")].join("\n")], ["cut", [of("BEGIN"), ...rows].join("\n")], ["in JSON", [of("BEGIN"), ...rows, of("END")].join("\\n")],
      ["cut in JSON", [of("BEGIN"), ...rows].join("\\n")], ["on one line", [of("BEGIN"), ...rows].join(" ")], ["with a header", [of("BEGIN"), "Proc-Type: 4,ENCRYPTED", "", ...rows].join("\n")],
    ] as const) {
      expect(redactSecrets(`The key:\n${text}\nThat was it.`), key).toEqual({ text: `The key:\n${REDACTED}\nThat was it.`, count: 1 });
    }
  });

  it("knows the keys of the common services, and a name that ends in password, key or token", () => {
    const keys = [`gh${"r_"}${mix(36)}`, `glp${"at-"}${mix(20)}`, `AI${"za"}${mix(35)}`, `sk${"_live_"}${mix(24)}`, `AS${"IA"}${"Q7ZX3M2K".repeat(2)}`, `xa${"pp-1-"}${mix(40)}`, `np${"m_"}${mix(36)}`, `Bearer ${mix(20)}.${mix(8)}`];
    for (const k of keys) expect(redactSecrets(`Use ${k} there`), k).toEqual({ text: `Use ${REDACTED} there`, count: 1 });
    for (const line of ["DB_PASSWORD=corr3ctHorse", "AWS_SECRET_ACCESS_KEY = corr3ctHorse", '"client_secret": "corr3ctHorse"', '"token": "corr3ctHorse"', "https://a.example/?access_token=corr3ctHorse"]) {
      expect(redactSecrets(line).text, line).not.toContain("corr3ctHorse");
      expect(looksSecret(line), line).toBe(true);
    }
    for (const line of ["DB_PASSWORD=$DB_PASSWORD", "MY_API_KEY = process.env.MY_API_KEY", "max_tokens: 100000", "token_type: bearer", "The bearer of this letter", "Set client_secret in the Vault"]) expect(redactSecrets(line), line).toEqual({ text: line, count: 0 });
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
