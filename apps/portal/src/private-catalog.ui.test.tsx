// @vitest-environment happy-dom
// BLD-21: the Server page's Private catalog: the last signed bundle import check by check, and the import command for the server.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { importCommand, keyLooksRight, verifySteps, type BundleStatus } from "./catalogbundle";
import { PrivateCatalog } from "./sections/Server";

const must = <T,>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

describe("verifySteps", () => {
  it("passes every check for an accepted bundle", () => {
    expect(verifySteps("valid").map((s) => s.state)).toEqual(["passed", "passed", "passed", "passed"]);
  });
  it("marks the check that refused it, the ones before as passed and the ones after as not reached", () => {
    expect(verifySteps("broken_signature").map((s) => s.state)).toEqual(["failed", "not_reached", "not_reached", "not_reached"]);
    expect(verifySteps("package_digest_mismatch").map((s) => s.state)).toEqual(["passed", "passed", "failed", "not_reached"]);
    expect(verifySteps("superseded").map((s) => s.state)).toEqual(["passed", "passed", "passed", "failed"]);
  });
  it("claims no check for an outcome it does not know", () => {
    expect(verifySteps("something_new").every((s) => s.state === "not_reached")).toBe(true);
  });
});

describe("importCommand", () => {
  it("fills in the command, quoting what a shell would split, and keeps placeholders for empty fields", () => {
    expect(importCommand({ dir: "/srv/b", key: "ab".repeat(32), email: "lena@halcyon.example" })).toBe(`mini portal import-bundle /srv/b --trusted-key ${"ab".repeat(32)} --operator lena@halcyon.example`);
    expect(importCommand({ dir: "/srv/my bundle", key: "", email: "" })).toBe("mini portal import-bundle '/srv/my bundle' --trusted-key TRUSTED_KEY_HEX --operator OPERATOR_EMAIL");
    expect(importCommand({ dir: "it's", key: "k", email: "e" })).toContain(`'it'\\''s'`);
    expect(keyLooksRight("ab".repeat(32))).toBe(true);
    expect(keyLooksRight("xyz")).toBe(false);
  });
});

describe("Private catalog section", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => act(() => render(null, root)));
  const status = (over: Partial<BundleStatus> = {}): BundleStatus => ({
    origins: { "com.acme.notes@1.0.0": { source: "acme export", signer: "abcdef0123456789", bundleVersion: 5, bundleSha256: "x" } },
    lastImport: { outcome: "valid", reason: "imported 1 package(s) from acme export", checkedAt: Date.now(), packages: [{ appId: "com.acme.notes", version: "1.0.0" }] },
    highestBundleVersion: 5, ...over,
  });

  it("shows the last import with every check passed and the apps it brought", async () => {
    await act(() => render(h(PrivateCatalog, { status: status(), email: "op@acme.test" }), root));
    expect(root.textContent).toContain("1 app version here came from a signed bundle · newest bundle imported: version 5");
    expect(root.textContent).toContain("Imported");
    expect([...root.querySelectorAll(".pt-bundle-steps li")].map((l) => l.getAttribute("data-state"))).toEqual(["passed", "passed", "passed", "passed"]);
    expect(root.textContent).toContain("com.acme.notes 1.0.0");
  });

  it("shows a refusal with the check that refused it", async () => {
    await act(() => render(h(PrivateCatalog, { status: status({ lastImport: { outcome: "broken_signature", reason: "", checkedAt: 1, packages: [] } }), email: "op@acme.test" }), root));
    expect(root.textContent).toContain("Refused");
    expect(root.textContent).toContain("does not verify against the key this portal trusts");
    expect(root.querySelector('.pt-bundle-steps li[data-state="failed"]')?.textContent).toContain("Signature matches");
  });

  it("opens the import dialog with the operator's email filled in and the command following each field", async () => {
    await act(() => render(h(PrivateCatalog, { status: status({ lastImport: null }), email: "op@acme.test" }), root));
    const open = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Import signed bundle"));
    await act(() => { open?.click(); });
    const cmd = () => document.querySelector('[aria-label="Command to run on the server"]')?.textContent;
    const copy = () => [...document.querySelectorAll("button")].find(button => button.textContent?.trim() === "Copy command");
    expect(copy()?.disabled).toBe(true);
    expect(document.body.textContent).toContain("Complete all three fields before copying.");
    expect(cmd()).toBe("mini portal import-bundle BUNDLE_DIR --trusted-key TRUSTED_KEY_HEX --operator op@acme.test");
    const dir = [...document.querySelectorAll("input")].find((i) => i.getAttribute("placeholder")?.startsWith("/srv/")) as HTMLInputElement;
    await act(() => { dir.value = "/srv/bundles/b1"; dir.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(cmd()).toContain("import-bundle /srv/bundles/b1 ");
    const key = [...document.querySelectorAll("input")].find((i) => i.getAttribute("placeholder")?.startsWith("64 hex")) as HTMLInputElement;
    await act(() => { key.value = "nothex"; key.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(document.body.textContent).toContain("A trusted key is 64 hex characters.");
    expect(copy()?.disabled).toBe(true);
    await act(() => { key.value = "ab".repeat(32); key.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(copy()?.disabled).toBe(false);
    const email = must([...document.querySelectorAll("input")].find(i => i.value === "op@acme.test"), "email");
    const fill = async (field: HTMLInputElement, value: string) => {
      await act(() => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    await fill(email, " ");
    expect(copy()?.disabled).toBe(true);
    expect(cmd()).toContain("--operator OPERATOR_EMAIL");
    await fill(email, "op@acme.test");
    expect(copy()?.disabled).toBe(false);
    await fill(dir, "");
    expect(copy()?.disabled).toBe(true);
    await fill(dir, "/srv/my bundle");
    expect(copy()?.disabled).toBe(false);
    expect(cmd()).toContain("import-bundle '/srv/my bundle' ");
    await fill(key, " ");
    expect(copy()?.disabled).toBe(true);
    expect(cmd()).toContain("--trusted-key TRUSTED_KEY_HEX");
  });
});
