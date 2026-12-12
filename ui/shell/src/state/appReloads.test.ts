// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { appReloads, wireAppReloads } from "./appReloads";
import { handleEvent } from "./store";

describe("reload of a relinked app's views", () => {
  beforeEach(() => { appReloads.value = {}; wireAppReloads(); });

  it("counts a relink for that app only", () => {
    handleEvent({ type: "apps.changed", appId: "dev.acme.thing", change: "relinked", at: 1 });
    handleEvent({ type: "apps.changed", appId: "dev.acme.thing", change: "relinked", at: 2 });
    expect(appReloads.value).toEqual({ "dev.acme.thing": 2 });
  });

  it("ignores every other kind of app change and a relink that names no app", () => {
    for (const change of ["installed", "enabled", "disabled", "stopped", "uninstalled"]) handleEvent({ type: "apps.changed", appId: "dev.acme.thing", change, at: 1 });
    handleEvent({ type: "apps.changed", change: "relinked", at: 2 });
    expect(appReloads.value).toEqual({});
  });

  it("is wired once, so one event is one reload", () => {
    wireAppReloads();
    handleEvent({ type: "apps.changed", appId: "dev.acme.thing", change: "relinked", at: 1 });
    expect(appReloads.value["dev.acme.thing"]).toBe(1);
  });
});
