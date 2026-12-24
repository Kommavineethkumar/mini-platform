// Pre-mended in the Portal (settings.html#premended; STA-05, STA-14, STA-18): the three parts a failed read says, worked out
// from the error alone, and the shell's word on the lab.
import { afterEach, describe, expect, it } from "vitest";
import { NOT_REACHED, PortalError } from "./host";
import { loadedWhen, portalFailure, premendedOn, setPremended, waitWords, watchPremended, PREMENDED_COMMAND } from "./premended";

afterEach(() => setPremended(false));

const err = (code: string, message: string, status = 0, detail?: unknown) => new PortalError(code, message, status, detail);

describe("the shell's word", () => {
  it("turns the lab on and off only for its own command", () => {
    let fn: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const off = watchPremended({ on: (_ev, f) => { fn = f; return () => { fn = undefined; }; } });
    const send = (cmd: { name: string; args?: unknown }) => { if (!fn) throw new Error("not watching"); fn(cmd); };
    send({ name: "labs.copycall", args: { on: true } });
    expect(premendedOn()).toBe(false);
    send({ name: PREMENDED_COMMAND, args: { on: true } });
    expect(premendedOn()).toBe(true);
    send({ name: PREMENDED_COMMAND, args: { on: "yes" } });
    expect(premendedOn()).toBe(false);
    off();
    expect(fn).toBeUndefined();
  });
});

describe("what a failed read says", () => {
  it("can't reach the portal: what is safe only for a read, and asks again once back online", () => {
    const f = portalFailure(err("upstream_error", NOT_REACHED), { read: true, canRetry: true });
    expect(f.kind).toBe("unreachable");
    expect(f.happened).toBe("Mini can’t reach the portal right now.");
    expect(f.safe).toBe("Nothing in your organisation was changed.");
    expect(f.todo).toMatch(/^Check your connection, then try again\. Mini also tries again once this computer is back online\.$/);
    expect(f.action).toBe("retry");
    expect(f.againOnline).toBe(true);
    expect(f.tone).toBe("error");
    // Not a read: nothing is vouched for.
    expect(portalFailure(err("upstream_error", NOT_REACHED), { canRetry: true }).safe).toBeUndefined();
    // No retry given: no button and no promise to try again.
    const bare = portalFailure(err("network_error", "Could not reach the portal"), { read: true });
    expect(bare.action).toBeUndefined();
    expect(bare.againOnline).toBe(false);
    expect(bare.todo).toBe("Check your connection.");
  });

  it("STA-05: data still on the page says when it was loaded, and the card is a warning", () => {
    const now = new Date(2026, 11, 10, 15, 0).getTime();
    const at = new Date(2026, 11, 10, 14, 2).getTime();
    const f = portalFailure(err("upstream_error", NOT_REACHED), { read: true, canRetry: true, loadedAt: at, now });
    const hhmm = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    expect(f.safe).toBe(`Showing what Mini last loaded at ${hhmm(at)}, which may be out of date. Nothing in your organisation was changed.`);
    expect(f.tone).toBe("warn");
    const before = new Date(2026, 11, 3, 9, 5).getTime();
    expect(loadedWhen(before, now)).toMatch(new RegExp(` at ${hhmm(before)}$`));
    expect(loadedWhen(at, now)).toBe(hhmm(at));
  });

  it("STA-18: a slow-down with its wait is counted down by the card, never sooner", () => {
    const f = portalFailure(err("rate_limited", "Too many requests", 429, { portalStatus: 429, retryAfterMs: 12_000 }), { read: true, canRetry: true });
    expect(f.kind).toBe("rate");
    expect(f.tone).toBe("warn");
    expect(f.waitMs).toBe(12_000);
    expect(f.todo).toBeUndefined();
    expect(f.againOnline).toBeUndefined();
    // No retry to run: the wait is said, nothing is promised.
    const said = portalFailure(err("rate_limited", "Too many requests", 429, { retryAfterMs: 90_000 }));
    expect(said.waitMs).toBeUndefined();
    expect(said.todo).toBe("Wait 2 minutes, then try again.");
    expect(waitWords(1000)).toBe("1 second");
  });

  it("a portal that answered with a 5xx, a timeout, a gone item", () => {
    expect(portalFailure(err("internal", "boom", 502, { portalStatus: 503 }), { canRetry: true }).kind).toBe("down");
    expect(portalFailure(err("upstream_error", "bad gateway", 502, { portalStatus: 502 }), { canRetry: true }).happened).toBe("The portal had a problem and could not answer.");
    expect(portalFailure(err("timeout", "The portal took too long to answer. Try again."), { canRetry: true }).kind).toBe("timeout");
    const gone = portalFailure(err("not_found", "That item no longer exists. It may have been deleted."), { canRetry: true, read: true });
    expect(gone.happened).toBe("That item no longer exists. It may have been deleted.");
    expect(gone.todo).toBe("Try again to load what is there now.");
  });

  it("someone else decides: a 403 has no button, an ended sign-in only opens Accounts", () => {
    const no = portalFailure(err("forbidden", "You do not have permission to do that. Ask an organisation admin.", 403), { read: true, canRetry: true });
    expect(no.kind).toBe("forbidden");
    expect(no.action).toBeUndefined();
    expect(no.happened).toBe("You do not have permission to do that.");
    expect(no.todo).toBe("Ask an organisation admin if you need it.");
    const ended = portalFailure(err("unauthenticated", "Your sign-in to this portal has expired.", 401), { read: true, canRetry: true });
    expect(ended.kind).toBe("session");
    expect(ended.action).toBe("accounts");
  });

  it("Mini's own host gone is not the portal; anything else keeps its words", () => {
    expect(portalFailure(err("network_error", "Could not reach Mini on this computer."), { canRetry: true }).kind).toBe("host");
    const other = portalFailure(err("conflict", "That name is taken.", 409), { read: true, canRetry: true });
    expect(other.kind).toBe("other");
    expect(other.happened).toBe("That name is taken.");
    expect(other.details).toBe("conflict · HTTP 409");
  });
});
