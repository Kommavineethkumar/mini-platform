import { describe, expect, it, vi } from "vitest";
import { makeAddOns } from "../src/addOns";

describe("mini.addOns", () => {
  it("lists rows, and leaves out what is not one", async () => {
    const request = vi.fn(async () => ({ items: [{ id: "a/go", title: "Go", from: "A", needs: "selection", secret: 1 }, { id: "b" }, null] }));
    expect(await makeAddOns(request).menu("editor.command")).toEqual([{ id: "a/go", title: "Go", from: "A", needs: "selection" }]);
    expect(request).toHaveBeenCalledWith("addons.menu", { point: "editor.command" }, expect.any(Number));
  });

  it("reads a shell that does not answer as no rows", async () => {
    expect(await makeAddOns(async () => { throw new Error("timeout"); }).menu("editor.command")).toEqual([]);
    expect(await makeAddOns(async () => ({})).menu("editor.command")).toEqual([]);
  });

  it("gives the add-on's answer, or an error with words to show", async () => {
    expect(await makeAddOns(async () => ({ ok: true, output: { text: "b" } })).run("p.q", "a/go", {})).toEqual({ ok: true, output: { text: "b" } });
    expect(await makeAddOns(async () => ({ ok: false, error: { code: "not_found", message: "That add-on is off." } })).run("p.q", "a/go", {})).toEqual({ ok: false, error: { code: "not_found", message: "That add-on is off." } });
    expect(await makeAddOns(async () => ({})).run("p.q", "a/go", {})).toEqual({ ok: false, error: { code: "internal", message: "The add-on did not answer." } });
    await expect(makeAddOns(async () => ({})).run("p.q", "", {})).rejects.toThrow("row from menu");
  });
});
