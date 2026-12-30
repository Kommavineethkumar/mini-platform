import { describe, expect, it } from "vitest";
import { normalizePath, pathSafety, requireSafePath } from "../src/policy";

describe("workspace path policy", () => {
  it("normalizes separators and accepts only paths under the granted root", () => {
    expect(normalizePath("src\\ui\\App.tsx", "/work/demo")).toBe("src/ui/App.tsx");
    expect(normalizePath("/work/demo/src/App.tsx", "/work/demo")).toBe("src/App.tsx");
    expect(normalizePath(".", "/work/demo")).toBe("");
    expect(() => normalizePath("/etc/passwd", "/work/demo")).toThrow(/inside the active workspace/);
    expect(() => normalizePath("C:\\Users\\a\\secret", "/work/demo")).toThrow(/inside the active workspace/);
  });
  it("does not silently act on a different file when a listed path has surrounding spaces", () => {
    expect(() => requireSafePath("draft.txt ", "/work/demo")).toThrow(/names that start or end with a space\. Rename the item outside Mini/);
    expect(() => requireSafePath(" draft.txt", "/work/demo")).toThrow(/names that start or end with a space\. Rename the item outside Mini/);
    expect(requireSafePath("draft.txt", "/work/demo")).toBe("draft.txt");
    expect(requireSafePath("folder/two words.txt", "/work/demo")).toBe("folder/two words.txt");
  });
  it("rejects NUL bytes and traversal even when it would normalize back inside", () => {
    expect(() => normalizePath("src/../../outside", "/work/demo")).toThrow(/leaves the active workspace/);
    expect(() => normalizePath("src\0/app.ts", "/work/demo")).toThrow(/NUL/);
  });
  it("marks credential, token, keychain, environment and private key locations blocked", () => {
    for (const p of [".ssh/id_ed25519", "home/.aws/credentials", ".gnupg/private-keys-v1.d/key", ".kube/config", ".config/gcloud/application_default_credentials.json", "Library/Keychains/login.keychain-db", "Application Support/Mini/token", "AppData/Roaming/Mini/state.db", ".local/share/mini/state", "secrets/.env.local", "certs/server.pem", "keys/signing.key", "tokens/access.json"]) {
      expect(pathSafety(p).blocked, p).toBe(true);
      expect(() => requireSafePath(p, "/work/demo"), p).toThrow(/blocked/);
    }
    expect(pathSafety("src/.env.example").secret).toBe(true);
  });
  it("leaves ordinary workspace files available", () => {
    expect(requireSafePath("src/README.md", "/work/demo")).toBe("src/README.md");
    expect(pathSafety("docs/credentials-for-demo.md").blocked).toBe(false);
  });
});
