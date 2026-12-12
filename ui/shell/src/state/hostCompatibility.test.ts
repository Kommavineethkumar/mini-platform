import { describe, expect, it } from "vitest";
import { blockedHostNotice } from "./hostCompatibility";

describe("a host compatibility block", () => {
  it("preserves only a previously enabled selected install", () => {
    const notice = { kind: "host_range", message: "Update Mini", keepSlot: true };
    expect(blockedHostNotice({ enabled: false, notices: [notice] } as never)).toBe("Update Mini");
    expect(blockedHostNotice({ enabled: false, notices: [{ ...notice, keepSlot: false }] } as never)).toBeUndefined();
    expect(blockedHostNotice({ enabled: false, notices: [{ ...notice, kind: "reserved_namespace" }] } as never)).toBeUndefined();
    expect(blockedHostNotice(undefined)).toBeUndefined();
  });
});
