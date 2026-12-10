import { describe, expect, it } from "vitest";
import type { ActivityEvent } from "@mini/types";
import { failedPill, whyFailed } from "../activity/whyFailed";

const ev = (error: unknown, o: Partial<ActivityEvent> = {}): ActivityEvent => ({
  id: "e1", at: 1_000_000, actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, kind: "action.invoke", appId: "dev.mini.notes",
  action: "notes.read.v1", summary: "Agent: Read note failed", result: "error", detail: { error }, ...o,
});

// The host's own words for each (crates/mini-store/src/protect.rs `locked_error`, dispatch's worker errors, and so on).
const LOCKED = { code: "conflict", message: "Your data is locked. Unlock Mini to read or save it.", detail: { reason: "sealed_locked", lock: "idle" } };

describe("why a logged action failed", () => {
  it("says nothing for a row that did not fail or kept no error", () => {
    expect(whyFailed(ev(LOCKED, { result: "ok" }))).toBeUndefined();
    expect(whyFailed(ev(LOCKED, { result: "denied" }))).toBeUndefined();
    expect(whyFailed(ev(LOCKED, { result: "pending" }))).toBeUndefined();
    expect(whyFailed(ev(undefined))).toBeUndefined();
    expect(whyFailed(ev("boom"))).toBeUndefined();
    expect(whyFailed({ ...ev(undefined), detail: null })).toBeUndefined();
  });

  it("a read Mini refused while locked (STA-21) is a refusal, says sealed content stayed closed, and has no button", () => {
    const w = whyFailed(ev(LOCKED));
    expect(w).toMatchObject({
      kind: "locked", tone: "blocked", pill: "Refused",
      happened: "Mini was locked, so it refused this. Sealed content opens only while Mini is unlocked.",
      safe: "Mini kept sealed content closed.",
    });
    expect(w?.fix).toBeUndefined();
    expect(w?.details).toContain("Your data is locked");
    expect(failedPill(ev(LOCKED))).toBe("Refused");
  });

  it("a full disk (STA-17) says so and only opens Diagnostics", () => {
    const w = whyFailed(ev({ code: "internal", message: "No space left on device (os error 28)" }));
    expect(w).toMatchObject({ kind: "storage", todo: "Free some space on this computer." });
    expect(w?.fix).toEqual({ label: "See what uses space", page: "settings", params: { section: "diagnostics" } });
    expect(w?.safe).toBeUndefined();
    expect(w?.details).toBe("internal: No space left on device (os error 28)");
    expect(failedPill(ev({ code: "internal", message: "No space left on device (os error 28)" }))).toBeUndefined();
  });

  it("an app that failed points at its own Library page, and claims nothing is safe", () => {
    const w = whyFailed(ev({ code: "worker_error", message: "TypeError: x is undefined" }));
    expect(w).toMatchObject({ kind: "app", happened: "The app failed while running this." });
    expect(w?.safe).toBeUndefined();
    expect(w?.fix).toEqual({ label: "Open its Library page", page: "library", params: { appId: "dev.mini.notes" } });
    // With no app to name there is no button.
    expect(whyFailed(ev({ code: "worker_error", message: "x" }, { appId: undefined }))?.fix).toBeUndefined();
  });

  it("a grant names the app the error is about, not only the row's", () => {
    const w = whyFailed(ev({ code: "capability_not_granted", message: "That permission has not been granted.", detail: { appId: "dev.mini.editor" } }));
    expect(w).toMatchObject({ kind: "grant", tone: "blocked", safe: "Mini did not let the app use what it was not allowed." });
    expect(w?.fix).toEqual({ label: "Open its Library page", page: "library", params: { appId: "dev.mini.editor" } });
  });

  it("no model connected says nothing went to a model and opens Models; a refused key claims nothing", () => {
    const m = whyFailed(ev({ code: "invalid_input", message: "no model provider is configured" }));
    expect(m).toMatchObject({ kind: "model", safe: "Nothing was sent to a model.", fix: { page: "settings", params: { section: "models" } } });
    const k = whyFailed(ev({ code: "invalid_input", message: "provider `openai` has no API key" }));
    expect(k).toMatchObject({ kind: "key", fix: { label: "Open Models" } });
    expect(k?.safe).toBeUndefined();
  });

  it("never offers to run the action again", () => {
    const errors = [
      LOCKED, { code: "timeout", message: "t" }, { code: "upstream_error", message: "bad gateway" }, { code: "internal", message: "oops" },
      { code: "request_expired", message: "The request expired before anyone answered." }, { code: "rate_limited", message: "slow" },
      { code: "not_found", message: "That note no longer exists." }, { code: "conflict", message: "Changed elsewhere." }, { code: "unauthenticated", message: "" },
      { message: "Could not reach the portal" }, { code: "denied_by_rule", message: "A rule blocks notes.delete.v1." },
    ];
    for (const e of errors) {
      const w = whyFailed(ev(e));
      expect(w, JSON.stringify(e)).toBeDefined();
      if (w?.fix) expect(["settings", "library"]).toContain(w.fix.page);
      expect(`${w?.happened} ${w?.todo ?? ""} ${w?.fix?.label ?? ""}`).not.toMatch(/\bTry again\b|\bRun again\b|\bRetry\b/);
    }
  });

  it("keeps the host's own words when they are plain, and its code behind Details", () => {
    const w = whyFailed(ev({ code: "not_found", message: "That note no longer exists" }));
    expect(w).toMatchObject({ kind: "notfound", happened: "That note no longer exists." });
    expect(w?.details).toBe("not_found: That note no longer exists");
    const raw = whyFailed(ev({ code: "weird_code", message: "ENOENT at /tmp/x:12" }));
    expect(raw?.happened).toBe("This did not finish, and what failed did not say why in plain words.");
    expect(raw?.details).toContain("ENOENT");
  });

  it("an error kept with words but no code is read by its words", () => {
    expect(whyFailed(ev({ message: "Could not reach the portal" }))?.kind).toBe("offline");
  });
});
