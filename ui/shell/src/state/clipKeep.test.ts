// Clipboard history, the safe parts (SRC-10): the conservative secret check, the concealed mark, and the saved choice.
import { describe, expect, it } from "vitest";
import { CLIP_KEEP_DEFAULT, heldLine, keepable, looksSecret, markedConcealed, parseClipKeep, secretReason, serializeClipKeep } from "./clipKeep";

describe("secretReason: what is never kept", () => {
  it("one-time codes beside a code cue", () => {
    expect(secretReason("Your verification code is 482913")).toBe("code");
    expect(secretReason("G-482913 is your Google verification code.")).toBe("code");
    expect(secretReason("Use 123 456 as your one-time passcode")).toBe("code");
    expect(secretReason("OTP: 99201")).toBe("code");
    expect(secretReason("Your PIN is 7741")).toBe("code");
    expect(secretReason("2FA 551 902")).toBe("code");
  });
  it("private keys", () => {
    expect(secretReason("-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----")).toBe("key");
    expect(secretReason("-----BEGIN RSA PRIVATE KEY-----\nMIIE")).toBe("key");
    expect(secretReason("-----BEGIN PRIVATE KEY-----")).toBe("key");
    expect(secretReason("-----BEGIN PGP PRIVATE KEY BLOCK-----")).toBe("key");
    expect(secretReason("PuTTY-User-Key-File-3: ssh-ed25519")).toBe("key");
  });
  it("tokens of known shapes", () => {
    expect(secretReason(`ghp_${"a1B2".repeat(9)}`)).toBe("token");
    expect(secretReason(`github_pat_${"A1b2".repeat(6)}`)).toBe("token");
    expect(secretReason("glpat-AbCdEfGhIj0123456789")).toBe("token");
    expect(secretReason("xoxb-1234567890-abcdefghij")).toBe("token");
    expect(secretReason("AKIAIOSFODNN7EXAMPLE")).toBe("token");
    expect(secretReason(`AIza${"x".repeat(35)}`)).toBe("token");
    expect(secretReason(`sk_live_${"4eC39HqLyjWDarjtT1zdp7dc"}`)).toBe("token");
    expect(secretReason(`sk-ant-api03-${"A".repeat(30)}`)).toBe("token");
    expect(secretReason(`sk-proj-${"Ab1".repeat(12)}`)).toBe("token");
    expect(secretReason(`npm_${"a".repeat(36)}`)).toBe("token");
    expect(secretReason("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U")).toBe("token");
    expect(secretReason("Authorization: Bearer abcDEF123456ghiJKL789")).toBe("token");
  });
  it("a password or secret written as name and value, and a web address with a password", () => {
    expect(secretReason("password: hunter22")).toBe("password");
    expect(secretReason('{"password": "s3cretValue"}')).toBe("password");
    expect(secretReason("OPENAI_API_KEY=abc123def456")).toBe("password");
    expect(secretReason("GITHUB_TOKEN=gh0123456789")).toBe("password");
    expect(secretReason("client_secret = 9f8e7d6c5b4a")).toBe("password");
    expect(secretReason("postgres://admin:pa55word@db.internal:5432/app")).toBe("password");
  });
  it("lets ordinary text through", () => {
    for (const text of [
      "dark-mode tokens v2",
      "https://harbour.dev/release",
      "Standup · Q3 notes",
      "secret token",
      "another secret",
      "token: string;",
      "const token = getToken(1);",
      "max_tokens: 4096",
      "Reset your password at the sign-in page",
      "Error code 404",
      "Access the 2024 report",
      "Pin to the top",
      "Call me on 0207 946 0018 at 3pm",
      "123456",
      "sk-short",
      "https://user@example.com/path",
      "The verification code feature ships in 2027, see the plan for the rollout and the long tail of edge cases we expect to meet along the way, including retries, expiry, locale and the error states that come with each of them",
    ]) expect(secretReason(text), text).toBeNull();
  });
});

describe("the concealed mark", () => {
  it("honours concealed and transient flags and the pasteboard types password managers set", () => {
    expect(markedConcealed({ concealed: true })).toBe(true);
    expect(markedConcealed({ transient: true })).toBe(true);
    expect(markedConcealed({ types: ["public.utf8-plain-text", "org.nspasteboard.ConcealedType"] })).toBe(true);
    expect(markedConcealed({ types: ["org.nspasteboard.TransientType"] })).toBe(true);
    expect(markedConcealed({ types: ["public.utf8-plain-text"] })).toBe(false);
    expect(markedConcealed({ concealed: "yes" })).toBe(false);
    expect(markedConcealed({})).toBe(false);
  });
  it("keepable: neither marked nor secret-looking", () => {
    expect(keepable({ text: "hello" })).toBe(true);
    expect(keepable({ text: "hello", concealed: true })).toBe(false);
    expect(keepable({ text: "Your login code is 1234" })).toBe(false);
    expect(keepable({ text: 3 })).toBe(false);
    expect(looksSecret("hello")).toBe(false);
  });
});

describe("the saved choice", () => {
  it("reads as on unless it says keep false, and keeps a valid start time", () => {
    expect(parseClipKeep(undefined)).toEqual(CLIP_KEEP_DEFAULT);
    expect(parseClipKeep(null)).toEqual({ keep: true, from: 0 });
    expect(parseClipKeep("off")).toEqual({ keep: true, from: 0 });
    expect(parseClipKeep({ keep: false })).toEqual({ keep: false, from: 0 });
    expect(parseClipKeep({ keep: true, from: 1700 })).toEqual({ keep: true, from: 1700 });
    expect(parseClipKeep({ keep: true, from: -5 })).toEqual({ keep: true, from: 0 });
    expect(parseClipKeep({ keep: true, from: Number.NaN })).toEqual({ keep: true, from: 0 });
  });
  it("round-trips, leaving out an empty start time", () => {
    expect(serializeClipKeep({ keep: false, from: 0 })).toEqual({ keep: false });
    expect(parseClipKeep(serializeClipKeep({ keep: true, from: 42 }))).toEqual({ keep: true, from: 42 });
  });
  it("leaves out a password of the shape Mini's launcher makes, and keeps an order number that only looks a little like one", () => {
    expect(looksSecret("kPz3wq-Hd8mTn-x5RbVe")).toBe(true);
    expect(looksSecret(" kPz3wq-Hd8mTn-x5RbVe\n")).toBe(true);
    for (const s of ["ABC123-DEF456-GHI789", "kPz3wq-Hd8mTn", "see kPz3wq-Hd8mTn-x5RbVe", "summer-winter-autumn"]) expect(looksSecret(s), s).toBe(false);
  });
  it("says how many copies were left out, never what they were", () => {
    expect(heldLine(0)).toBe("");
    expect(heldLine(1)).toBe("1 copy that looked like a password, code or key was not kept.");
    expect(heldLine(3)).toBe("3 copies that looked like passwords, codes or keys were not kept.");
  });
});
