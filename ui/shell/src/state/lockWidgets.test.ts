import { beforeEach, describe, expect, it } from "vitest";
import type { AudienceContext } from "@mini/types";
import { clearLockWidgets, LOCK_WIDGETS_MAX, lockFeed, lockLines, publishLockWidget, removeLockWidget, scrubLockFeed, viewLockWidget } from "./lockWidgets";

const ctx = (over: Partial<AudienceContext> = {}): AudienceContext => ({ surface: "lock", locked: true, presenting: false, widgetsWhenLocked: "redact", ...over } as AudienceContext);
const list = { items: [{ title: "Dentist 3pm", subtitle: "Dr Rao", private: true }], count: 1, private: true };
const pub = (key = "a/w") => ({ key, appId: "a", title: "Weather", data: { value: 21, unit: "C" }, privacy: "public" });

beforeEach(() => clearLockWidgets());

describe("lock widget feed", () => {
  it("keeps the raw data only for a widget that may show in full while locked", () => {
    publishLockWidget(pub(), "redact");
    publishLockWidget({ key: "a/p", appId: "a", title: "Agenda", data: list, privacy: "private" }, "redact");
    expect(lockFeed.value["a/w"].raw).toBeDefined();
    expect(lockFeed.value["a/p"].raw).toBeUndefined();
  });
  it("a private widget shows in full only when the person chose show-everything, and never a secret one", () => {
    publishLockWidget({ key: "a/p", appId: "a", title: "Agenda", data: list, privacy: "private" }, "show");
    publishLockWidget({ key: "a/s", appId: "a", title: "Vault", data: list, privacy: "secret" }, "show");
    expect(lockFeed.value["a/p"].raw).toBeDefined();
    expect(lockFeed.value["a/s"].raw).toBeUndefined();
  });
  it("draws no private text on a locked screen under the default setting", () => {
    publishLockWidget({ key: "a/p", appId: "a", title: "Agenda", data: list, privacy: "private" }, "redact");
    const v = viewLockWidget(lockFeed.value["a/p"], ctx());
    expect(JSON.stringify(v)).not.toContain("Dentist");
    expect(JSON.stringify(v)).not.toContain("Rao");
    expect(v.interactive).toBe(false);
  });
  it("hide shows nothing for a private widget", () => {
    publishLockWidget({ key: "a/p", appId: "a", title: "Agenda", data: list, privacy: "private" }, "redact");
    expect(viewLockWidget(lockFeed.value["a/p"], ctx({ widgetsWhenLocked: "hide" })).level).toBe("hidden");
  });
  it("scrub drops raw data that the new setting would not allow", () => {
    publishLockWidget({ key: "a/p", appId: "a", title: "Agenda", data: list, privacy: "private" }, "show");
    scrubLockFeed(ctx({ widgetsWhenLocked: "redact" }));
    expect(lockFeed.value["a/p"].raw).toBeUndefined();
    expect(JSON.stringify(viewLockWidget(lockFeed.value["a/p"], ctx()))).not.toContain("Dentist");
  });
  it("keeps at most LOCK_WIDGETS_MAX, removes and clears", () => {
    for (let i = 0; i < LOCK_WIDGETS_MAX + 3; i++) publishLockWidget(pub(`a/w${i}`));
    expect(Object.keys(lockFeed.value)).toHaveLength(LOCK_WIDGETS_MAX);
    removeLockWidget("a/w0");
    expect(Object.keys(lockFeed.value)).toHaveLength(LOCK_WIDGETS_MAX - 1);
    clearLockWidgets();
    expect(lockFeed.value).toEqual({});
  });
  it("lockLines uses a bar (no text) for a redacted item", () => {
    expect(lockLines({ items: [{ title: "x", redacted: true }, { title: "Open" }] })).toEqual([{ text: undefined }, { text: "Open" }]);
    expect(lockLines({ value: 3, unit: "km" })).toEqual([{ text: "3 km" }]);
  });
});
