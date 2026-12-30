import { describe, expect, it } from "vitest";
import { orderNotices } from "../src/notices";

const none = { alert: false, taken: false, copy: false, changed: false, partial: false };

describe("orderNotices", () => {
  it("gives nothing when nothing waits", () => {
    expect(orderNotices(none)).toEqual([]);
  });

  it("puts the error first, then the folder taken back, then the copy, then the partial text", () => {
    expect(orderNotices({ alert: true, taken: true, copy: true, changed: true, partial: true })).toEqual(["alert", "taken", "copy", "changed", "partial"]);
    expect(orderNotices({ ...none, partial: true, copy: true })).toEqual(["copy", "partial"]);
    expect(orderNotices({ ...none, taken: true, alert: true })).toEqual(["alert", "taken"]);
  });

  it("gives one kind alone when only it waits", () => {
    for (const kind of ["alert", "taken", "copy", "changed", "partial"] as const) expect(orderNotices({ ...none, [kind]: true })).toEqual([kind]);
  });
});
