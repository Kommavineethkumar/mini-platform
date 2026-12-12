import { describe, expect, it } from "vitest";
import { actionSource } from "./actionSource";

const APPS = [
  { id: "dev.mini.notes", kind: "app" as const },
  { id: "dev.acme.vim", kind: "plugin" as const },
  { id: "dev.acme.sync", kind: "service" as const },
  { id: "dev.old.app" },
];

describe("actionSource", () => {
  it("badges an action that an Add-on or another non-app package supplies", () => {
    expect(actionSource("dev.acme.vim", APPS)).toBe("Add-on");
    expect(actionSource("dev.acme.sync", APPS)).toBe("Service");
  });
  it("leaves an app's own action, an older host's row and an unknown package unbadged", () => {
    expect(actionSource("dev.mini.notes", APPS)).toBeNull();
    expect(actionSource("dev.old.app", APPS)).toBeNull();
    expect(actionSource("mcp", APPS)).toBeNull();
  });
});
