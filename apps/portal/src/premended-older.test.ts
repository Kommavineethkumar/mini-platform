// Pre-mended in the Portal, STA-06 (settings.html#premended; FLOWS.md "Older portal lacks a feature"): a route the portal
// does not have is said as an older portal, with nothing to press, and is never mistaken for an item that is gone.
import { describe, expect, it } from "vitest";
import { PortalError } from "./host";
import { isOlderPortal, missingRouteToast, portalFailure } from "./premended";

const err = (code: string, message: string, status = 0, detail?: unknown) => new PortalError(code, message, status, detail);
const noRoute = () => err("not_found", "No such endpoint.", 404, { portalStatus: 404 });

describe("STA-06, an older portal", () => {
  it("a missing route says the portal is older, what is safe for a read, and offers no Try again", () => {
    const f = portalFailure(noRoute(), { read: true, canRetry: true });
    expect(f.kind).toBe("older");
    expect(f.title).toBe("Not on this portal yet");
    expect(f.happened).toBe("The portal your organisation uses is older than this part of Mini, so it does not have this yet.");
    expect(f.safe).toBe("Nothing in your organisation was changed. The rest of the Portal is not affected.");
    expect(f.todo).toBe("Ask whoever runs your portal to update it.");
    expect(f.action).toBeUndefined();
    expect(f.againOnline).toBeUndefined();
    expect(f.waitMs).toBeUndefined();
    expect(f.tone).toBe("warn");
    expect(f.details).toBe("not_found · HTTP 404 · route not on this portal");
  });

  it("not a read: vouches for nothing", () => {
    expect(portalFailure(noRoute(), { canRetry: true }).safe).toBeUndefined();
  });

  it("an item that is gone stays 'No longer there' with Try again", () => {
    const gone = portalFailure(err("not_found", "No such policy.", 404, { portalStatus: 404 }), { read: true, canRetry: true });
    expect(gone.kind).toBe("notfound");
    expect(gone.action).toBe("retry");
    expect(isOlderPortal(err("not_found", "No such policy.", 404))).toBe(false);
  });

  it("a 405 counts, from the portal or the host's word on it; a 403 and a sign-in that ended do not", () => {
    expect(isOlderPortal(err("upstream_error", "Method not allowed", 405))).toBe(true);
    expect(isOlderPortal(err("upstream_error", "The portal refused the request.", 502, { portalStatus: 405 }))).toBe(true);
    expect(isOlderPortal(err("not_found", "No such endpoint."))).toBe(true);
    expect(portalFailure(err("forbidden", "No such endpoint.", 403), { read: true }).kind).toBe("forbidden");
    expect(portalFailure(err("unauthenticated", "x", 401), { read: true }).kind).toBe("session");
  });

  it("a failed action's toast names the older portal, and only for a missing route", () => {
    expect(missingRouteToast(noRoute())).toBe("This portal is older than this part of Mini, so it could not do that and nothing was changed. Ask whoever runs your portal to update it.");
    expect(missingRouteToast(err("not_found", "No such policy.", 404))).toBeUndefined();
    expect(missingRouteToast(err("conflict", "That name is taken.", 409))).toBeUndefined();
  });
});
