// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { withBoot } from "./AppFrame";
import { themePackPref, setInstalledPacks } from "../state/themePack";
import { themePref } from "../state/store";
import { must } from "../testSupport";

const mbOf = (url: string) => JSON.parse(must(new URL(url).searchParams.get("mb")));

describe("withBoot (the scheme and pack an app frame opens in)", () => {
  it("names the scheme and no tokens for Classic", () => {
    themePackPref.value = null; themePref.value = "dark";
    expect(mbOf(withBoot("http://h/apps/a/1/ui/index.html?view=main&instance=i", "dev.x"))).toEqual({ d: 1, t: null });
    themePref.value = "light";
    expect(mbOf(withBoot("http://h/apps/a/1/ui/index.html?view=main&instance=i", "dev.x")).d).toBe(0);
  });
  it("carries the pack's colours for the current scheme, and keeps the page's own query", () => {
    themePackPref.value = "dial"; themePref.value = "dark";
    const url = withBoot("http://h/apps/a/1/ui/index.html?view=main&instance=i", "dev.x");
    expect(new URL(url).searchParams.get("view")).toBe("main");
    const b = mbOf(url);
    expect(b.d).toBe(1);
    expect(b.t.ground).toBe("#131314");
    themePackPref.value = null; setInstalledPacks([]);
  });
});
