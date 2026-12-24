// Kind failures (labs.kind): the shared catalogue that turns any failure into plain sentences and at most one safe fix.
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostError, explain } from "../../api/client";
import { humanError, portalSlowDown } from "../common/errors";
import { classifyMessage, failureNote } from "../common/fixPlanners";
import { fixAction, kindFailure, kindLine, plainEnough, setKindFixRunner, type FailureKind, type KindFix } from "../common/kindFailures";

const host = (code: string, message = "", detail?: unknown, status = 400) => new HostError(status, { code: code as never, message, detail });

afterEach(() => { setKindFixRunner(null); });

describe("reading a failure", () => {
  const cases: [string, unknown, FailureKind][] = [
    ["a lost host session", host("unauthenticated", "missing token", undefined, 401), "session"],
    ["a fetch that never reached the host", new TypeError("Failed to fetch"), "host"],
    ["a full disk inside the host", host("internal", "No space left on device (os error 28)", undefined, 500), "storage"],
    ["SQLite's full disk", new Error("database or disk is full"), "storage"],
    ["Windows' full disk", host("internal", "There is not enough space on the disk. (os error 112)"), "storage"],
    ["a portal it cannot reach", host("upstream_error", "Could not reach the portal: connection refused", undefined, 502), "offline"],
    ["a locked Mini", host("forbidden", "Mini is locked", { reason: "sealed_locked" }, 423), "locked"],
    ["a rule", host("denied_by_rule", "Never let the agent send mail."), "rule"],
    ["no permission", host("forbidden", ""), "forbidden"],
    ["a capability not granted", host("capability_not_granted", "", { appId: "dev.mini.notes" }), "grant"],
    ["a declined request", host("request_denied"), "declined"],
    ["an expired request", host("request_expired"), "expired"],
    ["a missing item", host("not_found", "That note is gone."), "notfound"],
    ["no model provider", host("not_found", "no model provider named `anthropic`"), "model"],
    ["a provider with no key", host("internal", "provider `openai` has no API key"), "key"],
    ["a key the provider refused", host("upstream_error", "401 from provider", { status: 401, provider: "anthropic" }, 502), "key"],
    ["a rate limit", host("upstream_error", "slow down", { status: 429 }, 502), "rate"],
    ["a timeout", host("timeout"), "timeout"],
    ["an app that failed", host("worker_error", "TypeError: x is undefined"), "app"],
    ["something inside Mini", host("internal", "panicked at src/lib.rs:12"), "internal"],
  ];
  it.each(cases)("%s", (_, e, kind) => { expect(kindFailure(e).kind).toBe(kind); });

  it("reads the shell's own sentences back to their kind (what most pages hand ErrorState)", () => {
    expect(kindFailure(humanError(host("unauthenticated"))).kind).toBe("session");
    expect(kindFailure(explain(host("unauthenticated"))).kind).toBe("session");
    expect(kindFailure(humanError(new TypeError("Failed to fetch"))).kind).toBe("host");
    expect(kindFailure(explain(new TypeError("Failed to fetch"))).kind).toBe("host");
    expect(kindFailure(humanError(host("timeout"))).kind).toBe("timeout");
    expect(kindFailure(explain(host("request_expired"))).kind).toBe("expired");
    expect(kindFailure(humanError(host("internal", "No space left on device (os error 28)"))).kind).toBe("storage");
  });

  it("an error it does not know keeps its own words when they are plain, and never leads with a code", () => {
    const plain = kindFailure(new Error("The theme file is empty."));
    expect(plain).toMatchObject({ kind: "unknown", known: false, happened: "The theme file is empty." });
    const raw = kindFailure(new Error("ERR_BAD_THING at foo.js:12:4"));
    expect(raw.happened).toBe("That didn’t work.");
    expect(raw.details).toBe("ERR_BAD_THING at foo.js:12:4");
  });
});

describe("the sentences", () => {
  it("a full disk: what happened, no promise about what was kept, and Settings › Advanced › Diagnostics to see what uses space", () => {
    const f = kindFailure(host("internal", "No space left on device (os error 28)", undefined, 500));
    expect(f.happened).toBe("This computer’s disk is full, so Mini could not write what it needed to.");
    expect(f.safe).toBeUndefined();
    expect(f.todo).toBe("Free some space on this computer.");
    expect(f.fix).toEqual({ id: "settings", label: "See what uses space", section: "diagnostics" });
    expect(f.retryHelps).toBe(false);
    expect(f.details).toBe("internal · HTTP 500: No space left on device (os error 28)");
  });

  it("a lost session says nothing changed and offers to reload the window", () => {
    const f = kindFailure(host("unauthenticated", "missing token", undefined, 401));
    expect(f).toMatchObject({ safe: "Nothing was changed.", todo: "Reload the window to reconnect.", fix: { id: "reload", label: "Reload the window" }, retryHelps: false });
  });

  it("a rule keeps the host's own plain words and opens Agent and access, where the person decides", () => {
    const f = kindFailure(host("denied_by_rule", "Never let the agent send mail."));
    expect(f.happened).toBe("Never let the agent send mail.");
    expect(f.safe).toBe("Nothing was done.");
    expect(f.fix).toEqual({ id: "settings", label: "Open Agent and access", section: "agent" });
  });

  it("a model or key failure opens Models and never names or asks for the key", () => {
    const f = kindFailure(host("internal", "provider `openai` has no API key"));
    expect(f.fix).toEqual({ id: "settings", label: "Open Models", section: "models" });
    expect(`${f.happened} ${f.todo}`).not.toMatch(/sk-|API key:/);
  });

  it("a grant opens the app's Library page only when the error names the app", () => {
    expect(kindFailure(host("capability_not_granted", "", { appId: "dev.mini.notes" })).fix).toEqual({ id: "library", label: "Open its Library page", appId: "dev.mini.notes" });
    expect(kindFailure(host("capability_not_granted", "")).fix).toBeUndefined();
  });

  it("offers Try again only when the caller can try again, and the link words only promise a retry the caller makes itself", () => {
    expect(kindFailure(host("timeout")).fix).toBeUndefined();
    expect(kindFailure(host("timeout"), { canRetry: true }).fix).toEqual({ id: "retry", label: "Try again" });
    const toast = kindFailure(new TypeError("Failed to fetch"), { canRetry: true });
    expect(toast.todo).toBe("Check that Mini is still running, then try again.");
    expect(toast.safe).toBeUndefined();
    const card = kindFailure(new TypeError("Failed to fetch"), { canRetry: true, autoRetry: true });
    expect(card.safe).toBe("Nothing was lost. Mini will try again when it reconnects.");
  });

  it("a rate limit says how long to wait when the host says", () => {
    expect(kindFailure(host("rate_limited", "", { retryAfterMs: 12_000 })).todo).toBe("Wait 12 seconds, then try again.");
  });

  it("a portal 429 in the shell's own words is the rate kind, with Pre-mended's words where the caller counts the wait down", () => {
    const said = portalSlowDown(12_000);
    expect(classifyMessage(said)).toBe("limit");
    const plain = kindFailure(said, { canRetry: true });
    expect(plain.kind).toBe("rate");
    expect(plain.todo).toBe("Wait 12 seconds, then try again.");
    const counted = kindFailure(host("rate_limited", "Too Many Requests", { portalStatus: 429, retryAfterMs: 12_000 }, 429), { canRetry: true, autoRetry: true });
    expect(counted.kind).toBe("rate");
    expect(counted.safe).toBe(failureNote(said, { canRetry: true })?.safe);
    expect(counted.todo).toBe("Mini tries again by itself once the wait is over, or press Try again now.");
  });

  it("never leads with a raw code, for any kind", () => {
    const all = [
      host("unauthenticated"), host("forbidden"), host("not_found"), host("invalid_input", "bad_field"), host("capability_not_declared"),
      host("capability_not_granted"), host("denied_by_rule"), host("request_expired"), host("request_denied"), host("conflict"),
      host("unsupported_role"), host("worker_error", "boom"), host("timeout"), host("upstream_error", "HTTP 502 bad gateway"), host("internal"),
      new TypeError("Failed to fetch"), new Error("EACCES: permission denied"), "", undefined, null, 42,
    ];
    for (const e of all) {
      const f = kindFailure(e);
      expect(f.happened.length).toBeGreaterThan(3);
      expect(f.happened).not.toMatch(/^[a-z]+(?:_[a-z]+)+$|\bHTTP \d{3}|\bE[A-Z]{3,}\b|os error/);
    }
  });

  it("never offers a fix outside retry, reload, opening a Settings section or opening a Library page", () => {
    const ok = new Set(["retry", "reload", "settings", "library"]);
    const okSections = new Set(["models", "agent", "diagnostics"]);
    const errs = [host("unauthenticated"), host("internal", "No space left on device"), host("denied_by_rule"), host("internal", "no model provider configured"), host("capability_not_granted", "", { app: "x" }), host("timeout"), new TypeError("x")];
    for (const e of errs) {
      const fix = kindFailure(e, { canRetry: true }).fix;
      if (!fix) continue;
      expect(ok.has(fix.id)).toBe(true);
      if (fix.id === "settings") expect(okSections.has(fix.section)).toBe(true);
    }
  });
});

describe("helpers", () => {
  it("plainEnough keeps short sentences and refuses codes, paths, stacks and system numbers", () => {
    expect(plainEnough("That note is gone.")).toBe(true);
    for (const s of ["not_found", "ENOSPC: no space", "No space (os error 28)", "TypeError: x", "at foo (a.js:1:2)", "see https://x", "lower case start", "HTTP 404 Not Found", "x".repeat(200)]) expect(plainEnough(s)).toBe(false);
  });

  it("kindLine puts the lead first, then what happened, what is safe and the one thing to do", () => {
    const f = kindFailure(host("unauthenticated"));
    expect(kindLine(f, "Could not remember that: ")).toBe("Could not remember that. Mini lost its connection to its own host on this computer, so it could not do that. Nothing was changed. Reload the window to reconnect.");
    expect(kindLine({ happened: "A.", todo: "B." })).toBe("A. B.");
  });

  it("fixAction: retry needs the caller's retry; the others need the shell's runner", () => {
    const retry = vi.fn();
    expect(fixAction({ id: "retry", label: "Try again" })).toBeUndefined();
    const r = fixAction({ id: "retry", label: "Try again" }, retry)!;
    r.run();
    expect(retry).toHaveBeenCalledTimes(1);
    const fix: KindFix = { id: "settings", label: "Open Models", section: "models" };
    expect(fixAction(fix)).toBeUndefined();
    const runner = vi.fn();
    setKindFixRunner(runner);
    fixAction(fix)!.run();
    expect(runner).toHaveBeenCalledWith(fix);
  });
});
