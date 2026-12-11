// @vitest-environment happy-dom
// "Change it by pointing" inside Remote: Remote now names its Touch Bar's focused app, top-bar alerts, pair button and the deck's
// app rail and top-bar list, so its five settings reach the panel. Read from Remote's real manifest, this checks what the panel may
// do with each: with `labs.pointlive` off nothing changes in place; with it on, only Haptic feedback does, while whether Remote keeps
// to one app, what the top bar and a request show on a paired phone, and the Pocket Mini lab stay links that open their own row.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { labPointLive, resetLabsForTest } from "../../state/labs";
import { appControlKind, heldReason } from "./pointAppControls";
import type { AppSettingInfo } from "./pointFrame";

const apps = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../apps");
const settings = (JSON.parse(readFileSync(resolve(apps, "remote", "manifest.json"), "utf8")) as { settings: AppSettingInfo[] }).settings;
const byKey = (key: string): AppSettingInfo => {
  const s = settings.find((x) => x.key === key);
  if (!s) throw new Error(`no setting ${key}`);
  return s;
};

const REMOTE = "dev.mini.remote";
// Every row Remote's part map names (apps/remote/src/pointParts.ts).
const ROWS = ["followActiveByDefault", "showTopbarActivities", "hapticFeedback", "requestDetails", "labsPocket"];

afterEach(() => { resetLabsForTest(); });

describe("Remote's named rows in the pointing panel", () => {
  it("change nothing in place while pointlive is off", () => {
    labPointLive.value = false;
    for (const k of ROWS) expect(appControlKind(REMOTE, byKey(k)), k).toBeUndefined();
  });

  it("with pointlive on, let only Haptic feedback change in place", () => {
    labPointLive.value = true;
    expect(ROWS.filter((k) => appControlKind(REMOTE, byKey(k)))).toEqual(["hapticFeedback"]);
    expect(appControlKind(REMOTE, byKey("hapticFeedback"))).toBe("switch");
  });

  it("hold back what a paired phone shows, which app Remote keeps to, and the lab", () => {
    labPointLive.value = true;
    for (const k of ["showTopbarActivities", "requestDetails", "followActiveByDefault"]) expect(heldReason(REMOTE, byKey(k)), k).toBe("guard");
    expect(heldReason(REMOTE, byKey("labsPocket"))).toBe("labs");
  });
});
