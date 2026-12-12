// SEC1: an install that would take over another publisher's app id, and the new capabilities in the install review.
import { describe, expect, it } from "vitest";
import { HostError, normalizeReview } from "../../api/client";
import { capabilityInfo } from "../common/capabilities";
import { existingText, reviewLines, sourceText, takenBy } from "../library/logic";

// What the host sends (apps::begin_install_with / apps::review_json).
const existing = { appId: "dev.mini.notes", name: "Notes", version: "1.2.0", publisher: "Mini", publisherId: "mini", source: "local", scope: { kind: "user" } };
const taken = new HostError(409, { code: "conflict", message: "You already have an app with the id dev.mini.notes", detail: { reason: "app_id_taken", existing } });

describe("app_id_taken", () => {
  it("is recognised with the app it would replace", () => {
    expect(takenBy(taken)).toMatchObject({ name: "Notes", publisher: "Mini", source: "local", version: "1.2.0" });
  });
  it("is not confused with other conflicts or other errors", () => {
    expect(takenBy(new HostError(409, { code: "conflict", message: "x", detail: { reason: "action_id_taken", action: "notes.create.v1" } }))).toBeUndefined();
    expect(takenBy(new HostError(409, { code: "conflict", message: "checksum" }))).toBeUndefined();
    expect(takenBy(new HostError(403, { code: "forbidden", message: "x", detail: { reason: "app_id_taken" } }))).toBeUndefined();
    expect(takenBy(new Error("boom"))).toBeUndefined();
  });
  it("copes with a thin detail", () => {
    const e = new HostError(409, { code: "conflict", message: "x", detail: { reason: "app_id_taken" } });
    expect(takenBy(e)).toMatchObject({ name: "another app", publisher: "another publisher" });
  });
  it("says who the current app is from in words", () => {
    expect(existingText(takenBy(taken)!)).toBe("Notes 1.2.0 from Mini, installed from Mini's built-in catalog");
    expect(sourceText("portal:acct_1")).toBe("your organisation's portal");
    expect(sourceText("file")).toBe("a package file");
    expect(sourceText("dev")).toBe("a development build");
  });
});

describe("a replace review", () => {
  const raw = {
    id: "rev_9", appId: "dev.mini.notes", name: "Notes", version: "9.0.0", publisher: "Someone Else", scope: { kind: "user" }, source: "file",
    capabilities: [{ id: "storage.kv", reason: null, constraints: {}, label: "Keep its own data", autoGranted: true, perUse: false }],
    replaces: existing, warning: "This package uses the id dev.mini.notes of an app you already have from Mini (local). Installing it removes that app and all of its data; the new one starts empty.",
  };
  it("keeps what is being replaced and the host's warning", () => {
    const r = normalizeReview(raw);
    expect(r.replaces).toMatchObject({ name: "Notes", publisher: "Mini" });
    expect(r.warning).toMatch(/removes that app and all of its data/);
  });
  it("has neither for an ordinary review", () => {
    const r = normalizeReview({ ...raw, replaces: undefined, warning: undefined });
    expect(r.replaces).toBeUndefined();
    expect(r.warning).toBeUndefined();
  });
});

describe("perUse capabilities", () => {
  const review = normalizeReview({
    id: "r", appId: "x.app", name: "X", version: "1", publisher: "P", scope: { kind: "user" },
    capabilities: [
      { id: "vault", reason: "Fill logins", label: "Ask you each time", autoGranted: false, perUse: true },
      { id: "model", reason: "", label: "Use your AI models", autoGranted: false, perUse: false },
    ],
  });
  it("are flagged on their review line, others are not", () => {
    const lines = reviewLines(review);
    expect(lines.find((l) => l.id === "vault")?.perUse).toBe(true);
    expect(lines.find((l) => l.id === "model")?.perUse).toBe(false);
  });
});

describe("new capabilities in the review", () => {
  it("read in plain words without special casing", () => {
    expect(capabilityInfo("shell.views").sentence).toBe("Open other apps and hand them what to do (for example, ask the Agent)");
    expect(capabilityInfo("schedule").sentence).toBe("Run its own actions on a schedule while Mini is open");
    expect(capabilityInfo("device.microphone")).toMatchObject({ sentence: "Use your microphone while you talk to it", sensitive: true });
  });
  it("go through the normal accept path", () => {
    const review = normalizeReview({
      id: "r", appId: "x.app", name: "X", version: "1", publisher: "P", scope: { kind: "user" },
      capabilities: ["storage.kv", "shell.views", "schedule", "device.microphone"].map((id) => ({ id, autoGranted: id === "storage.kv" })),
    });
    const lines = reviewLines(review);
    expect(lines.filter((l) => !l.autoGranted).map((l) => l.id)).toEqual(["shell.views", "schedule", "device.microphone"]);
    expect(lines.every((l) => l.accepted)).toBe(true);
  });
});
