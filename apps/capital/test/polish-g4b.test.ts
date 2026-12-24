// Seen on screen in the r2 pass: raw capital fields fought the kit date, time and number fields (mono font, different
// heights, clipped AM, muted labels), selects lost their chevron, and the primary button was black.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
describe("capital field styling", () => {
  it("leaves kit fields (.inp) alone: the raw-field rule skips them", () => {
    expect(css).toMatch(/input:not\(\.inp, \[type=checkbox\], \[type=file\]\), select:not\(\.inp\), textarea:not\(\.inp\) \{/);
    expect(css).not.toMatch(/input\[type="date"\], input\[type="time"\], input\[type="number"\] \{\s*font-family: var\(--mono\)/);
  });
  it("gives raw fields the kit field height and the kit chevron", () => {
    expect(css).toMatch(/height: var\(--field-h\)/);
    expect(css).toMatch(/select:not\(\.inp\) \{[^}]*linear-gradient\(45deg, transparent 38%/s);
  });
  it("uses the kit label voice and the accent primary button", () => {
    expect(css).toMatch(/\nlabel \{[^}]*font-weight: (600|var\(--fw-semibold\)); color: var\(--ink\)/);
    expect(css).toMatch(/button\.primary \{ background: var\(--fill-sheen\), var\(--accent-fill\)/);
  });
  it("keeps typed text regular weight inside a bold label", () => {
    expect(css).toMatch(/font-weight: var\(--fw-regular, 400\)/);
  });
  it("lays the backup export and import controls in one gapped row, and primary-styles Share", () => {
    expect(read("../src/BackupView.tsx")).toContain('<div class="actions">');
    expect(css).toMatch(/\.actions \{ display: flex; flex-wrap: wrap;[^}]*gap: var\(--sp-2\)/);
    // The Share button reads "Sharing…" while it works (since "retire canceled Team board shares"); it stays primary-styled.
    expect(read("../src/PromoteDialog.tsx")).toMatch(/<button (?:type="submit" )?class="primary"[^>]*>\{busy \? "Sharing…" : "Share"\}<\/button>/);
  });
});
