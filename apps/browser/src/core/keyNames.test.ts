// The Browser's own sentences name the keys of the computer they are read on: never ⌘ or Option on Windows, never Ctrl on a Mac.
import { afterEach, describe, expect, it, vi } from "vitest";
import { KINDS } from "./extHole";
import { lookAgainTitle } from "./lookAgain";
import { historyRowTitle } from "./lookAgainHistory";

const on = (os: "windows" | "mac") => vi.stubGlobal("navigator", os === "mac"
  ? { platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 }
  : { platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", maxTouchPoints: 0 });
afterEach(() => vi.unstubAllGlobals());

describe("keys in the Browser's sentences", () => {
  const change = { total: 2, since: Date.now() - 86_400_000 } as unknown as Parameters<typeof historyRowTitle>[1];
  const readLater = () => KINDS.flatMap((k) => k.offers).find((o) => o.name === "Read later")?.how;
  it("are Ctrl and Alt on Windows", () => {
    on("windows");
    expect(lookAgainTitle()).toBe("Look again (Ctrl+R): reload and show what changed. Alt-click to only reload.");
    expect(readLater()).toMatch(/^Ctrl\+Shift\+B puts a page on your Read later list/);
    expect(historyRowTitle("https://a.example/", change, Date.now())).not.toContain("Option");
  });
  it("are ⌘ and Option on a Mac", () => {
    on("mac");
    expect(lookAgainTitle()).toBe("Look again (⌘R): reload and show what changed. Option-click to only reload.");
    expect(readLater()).toMatch(/^⇧⌘B puts a page on your Read later list/);
  });
});
