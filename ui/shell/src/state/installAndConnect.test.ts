import { describe, expect, it } from "vitest";
import { normalizeReview } from "../api/client";
import { acceptedIds, reviewLines } from "../pages/library/logic";
import { connectBody, connectDoneText, connectLabel, validateConnect, type ConnectForm } from "../pages/settings/accountsLogic";

// What the host really sends for an install that needs a permission review (apps::review_json).
const hostReview = {
  id: "rev_123", appId: "dev.mini.terminal", name: "Terminal", version: "0.1.0", publisher: "Mini", description: "A shell", category: "developer",
  sha256: "abc", scope: { kind: "user" }, source: "local", expiresAt: 99,
  capabilities: [
    { id: "storage.kv", reason: "Keep state", constraints: {}, label: "Store its own data", autoGranted: true },
    { id: "host.pty", reason: "Run a shell", constraints: {}, label: "Run terminals", autoGranted: false },
  ],
};

describe("install review from the host", () => {
  it("is reshaped so the confirm call gets the host's review id", () => {
    const r = normalizeReview(hostReview);
    expect(r.reviewId).toBe("rev_123");
    expect(r.app).toMatchObject({ id: "dev.mini.terminal", name: "Terminal", version: "0.1.0", publisher: "Mini" });
    expect(r.scope).toEqual({ kind: "user" });
    expect(r.capabilities.map((c) => c.id)).toEqual(["storage.kv", "host.pty"]);
    expect(r.capabilities[1]).toMatchObject({ reason: "Run a shell", label: "Run terminals", autoGranted: false });
  });
  it("leaves an already normalised review alone", () => {
    const r = normalizeReview(hostReview);
    expect(normalizeReview(r)).toBe(r);
  });
  it("feeds the review dialog: every permission on, automatic ones always confirmed", () => {
    const lines = reviewLines(normalizeReview(hostReview));
    expect(acceptedIds(lines)).toEqual(["storage.kv", "host.pty"]);
    lines[1]!.accepted = false;
    expect(acceptedIds(lines)).toEqual(["storage.kv"]);
  });
});

describe("creating an account (first-time sign-up)", () => {
  const f = (o: Partial<ConnectForm> = {}): ConnectForm => ({ mode: "create", portal: "portal.test:7500", email: "new@acme.test", password: "longenough", name: " Nia ", invite: "", ...o });
  it("sends register:true with a name and no invite", () => {
    expect(connectBody(f())).toEqual({ portalUrl: "https://portal.test:7500", email: "new@acme.test", password: "longenough", name: "Nia", register: true });
    expect(connectBody(f({ mode: "signin" }))).not.toHaveProperty("register");
  });
  it("needs a name and a password of 8 characters", () => {
    expect(validateConnect(f())).toEqual({});
    expect(validateConnect(f({ name: " " })).name).toBeDefined();
    expect(validateConnect(f({ password: "short" })).password).toMatch(/8/);
    expect(validateConnect(f({ portal: "" })).portal).toBeDefined();
  });
  it("labels the button and the toast", () => {
    expect(connectLabel("create")).toBe("Create account");
    expect(connectLabel("signin", true)).toBe("Connecting...");
    expect(connectDoneText("create")).toBe("Account created");
  });
});
