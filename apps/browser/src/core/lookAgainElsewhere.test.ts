// Look again (Labs): which storage changes matter to every Browser view, and which pages went (core/lookAgainElsewhere.ts).
import { describe, expect, it } from "vitest";
import { LOOK_KV, NEVER_KV_KEY, snapshotKey } from "./lookAgain";
import { SIGNED_IN_KV_KEY } from "./lookAgainSignedIn";
import { forgottenBetween, lookStorageChange } from "./lookAgainElsewhere";

const APP = "dev.mini.browser";

describe("lookStorageChange", () => {
  it("knows the index and the two site lists, and nothing else", () => {
    expect(lookStorageChange({ key: LOOK_KV.index, appId: APP, workspace: "w" }, APP, "w")).toBe("kept");
    expect(lookStorageChange({ key: NEVER_KV_KEY }, APP, "w")).toBe("sites");
    expect(lookStorageChange({ key: SIGNED_IN_KV_KEY }, APP, "w")).toBe("sites");
    expect(lookStorageChange({ key: LOOK_KV.page("abc") }, APP, "w")).toBeNull();
    expect(lookStorageChange({ key: "browser.history" }, APP, "w")).toBeNull();
    expect(lookStorageChange({}, APP, "w")).toBeNull();
    expect(lookStorageChange(null, APP, "w")).toBeNull();
    expect(lookStorageChange("browser.lookAgain.index", APP, "w")).toBeNull();
  });

  it("leaves another app's and another workspace's storage alone", () => {
    expect(lookStorageChange({ key: LOOK_KV.index, appId: "dev.mini.notes" }, APP, "w")).toBeNull();
    expect(lookStorageChange({ key: LOOK_KV.index, workspace: "other" }, APP, "w")).toBeNull();
    // An event that names neither, or a view that does not know its own, still counts.
    expect(lookStorageChange({ key: LOOK_KV.index }, undefined, undefined)).toBe("kept");
    expect(lookStorageChange({ key: LOOK_KV.index, appId: APP, workspace: "w" }, undefined, undefined)).toBe("kept");
  });
});

describe("forgottenBetween", () => {
  const a = snapshotKey("https://a.example/");
  const b = snapshotKey("https://b.example/", "project-x");

  it("matches only pages this view knew as kept that the index no longer holds", () => {
    const gone = forgottenBetween(new Set([a, b]), new Set([b]));
    expect(gone).not.toBeNull();
    expect(gone?.("https://a.example/")).toBe(true);
    expect(gone?.("https://b.example/", "project-x")).toBe(false);
    // The same address in another profile is another page.
    expect(gone?.("https://a.example/", "project-x")).toBe(false);
    // A page never known as kept is never matched.
    expect(gone?.("https://c.example/")).toBe(false);
  });

  it("answers null when nothing went", () => {
    expect(forgottenBetween(new Set([a]), new Set([a, b]))).toBeNull();
    expect(forgottenBetween(new Set(), new Set())).toBeNull();
  });
});
