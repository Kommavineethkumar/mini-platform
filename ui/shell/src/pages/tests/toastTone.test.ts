import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// A toast that says something did not work must be drawn as a failure (warn icon, failure colour). The plain `toast` is the
// neutral one and draws a check mark, so "Couldn't copy the link" beside a check read as success.
const root = join(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const files = execFileSync("git", ["ls-files", "apps/*/src/*", "ui/shell/src/*"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 })
  .split("\n").filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f) && !f.startsWith("apps/portal/"));
// A call to the neutral toast whose arguments hold a failure sentence: `toast("Could not …")`, `toast(ok ? "Copied" : "Couldn't …")`.
const FAIL = /(?:ui\.toast|shellToast|props\.toast)\((?:[^"'`]|"[^"]*"|'[^']*'|`[^`]*`)*?["'`](?:Could not|Couldn['’]t|Unable to|Failed to|Mini could not|Mini couldn['’]t)/;

describe("failure toasts", () => {
  it("none of the app or shell code raises a failure sentence with the neutral toast", () => {
    const bad: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(root, f), "utf8");
      text.split("\n").forEach((line, i) => { if (FAIL.test(line) && !/toastError|"error"\)|setNotice/.test(line)) bad.push(`${f}:${i + 1}: ${line.trim().slice(0, 120)}`); });
    }
    expect(bad).toEqual([]);
  });
  it("the Browser's copy failures use the failure toast", () => {
    const tabs = readFileSync(join(root, "apps/browser/src/tabActions.ts"), "utf8");
    expect(tabs).toContain("else mini.ui.toastError(failed)");
  });
  it("the shell draws a bridge toast with tone error with the warn icon, which the toast stack turns into the failure tone", () => {
    const frame = readFileSync(join(root, "ui/shell/src/frame/AppFrame.tsx"), "utf8");
    expect(frame).toContain('icon: msg.tone === "error" ? "warn" : undefined');
    const overlays = readFileSync(join(root, "ui/shell/src/frame/Overlays.tsx"), "utf8");
    expect(overlays).toContain('kind: t.icon === "warn" ? "warn"');
  });
});
