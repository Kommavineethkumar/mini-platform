import { describe, expect, it } from "vitest";
import { appTags, missingFor, missingLine } from "./appTags";

const entry = (manifest: Record<string, unknown>, kind?: "app" | "service") => ({ kind, manifest: manifest as never });
const caps = (...ids: string[]) => ids.map((id) => ({ id }));

describe("an app's tags", () => {
  it("a plain app has none, and neither does one that only reads files", () => {
    expect(appTags(entry({ capabilities: caps("storage.kv", "host.fs") }))).toEqual([]);
    expect(appTags({})).toEqual([]);
  });

  it("says that it works in the background: a service, or an app with triggers", () => {
    expect(appTags(entry({}, "service")).map((t) => t.label)).toEqual(["Works in the background"]);
    expect(appTags(entry({ background: { triggers: [{ id: "a" }] } })).map((t) => t.id)).toEqual(["background"]);
    expect(appTags(entry({ background: { triggers: [] } }))).toEqual([]);
  });

  it("says that it uses this computer, at most two tags in one order", () => {
    expect(appTags(entry({ background: { triggers: [{ id: "a" }] }, capabilities: caps("host.process", "host.pty") })).map((t) => t.id)).toEqual(["background", "computer"]);
  });

  it("what it needs and is not here comes alone, with the reason", () => {
    const e = entry({ capabilities: caps("host.pty", "host.process"), requires: ["host.pty", "host.process"], background: { triggers: [{ id: "a" }] } });
    const here = { "host.pty": { available: false, reason: "desktop_only" }, "host.process": { available: false, reason: "desktop_only" } };
    expect(appTags(e, here)).toEqual([{ id: "missing", label: "Not on this computer", kind: "warn", title: "Needs a terminal and to run other programs. That works only in Mini on a computer." }]);
    expect(missingLine(missingFor(e, {}))).toBe("");
  });

  it("a capability it asks for but does not require never marks it as missing", () => {
    expect(appTags(entry({ capabilities: caps("host.pty") }), { "host.pty": { available: false } }).map((t) => t.id)).toEqual(["computer"]);
  });
});
