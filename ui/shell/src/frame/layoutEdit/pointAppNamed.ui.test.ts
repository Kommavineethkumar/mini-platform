// @vitest-environment happy-dom
// "Change it by pointing" inside Voice and System Monitor (round thirty-seven): both now name parts, so their rows reach the panel.
// Read from the apps' real manifests, this checks what the panel may do with each: with `labs.pointlive` off nothing changes in
// place; with it on, only a plain choice that decides nothing about listening, sending, speaking or a lab does (Refresh every), while
// every Voice row (guards, text and a number) and System Monitor's lab switch stay links that open their own row.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { labPointLive, resetLabsForTest } from "../../state/labs";
import { appControlKind, heldReason } from "./pointAppControls";
import type { AppSettingInfo } from "./pointFrame";

const apps = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../apps");
const settingsOf = (app: string): AppSettingInfo[] =>
  (JSON.parse(readFileSync(resolve(apps, app, "manifest.json"), "utf8")) as { settings: AppSettingInfo[] }).settings;
const byKey = (list: AppSettingInfo[], key: string): AppSettingInfo => {
  const s = list.find((x) => x.key === key);
  if (!s) throw new Error(`no setting ${key}`);
  return s;
};

const VOICE = "dev.mini.voice";
const SYSMON = "dev.mini.sysmon";
// Every row the two apps' part maps name (apps/voice/src/pointParts.ts, apps/sysmon/src/pointParts.ts).
const VOICE_ROWS = ["shortcut", "wake", "autoSend", "afterReply", "speakReplies", "inputDevice", "noiseGate", "provider", "language", "voice", "rate", "narrate"];
const SYSMON_ROWS = ["refresh", "labsPond"];

afterEach(() => { resetLabsForTest(); });

describe("Voice's and System Monitor's named rows in the pointing panel", () => {
  it("change nothing in place while pointlive is off", () => {
    labPointLive.value = false;
    const voice = settingsOf("voice"), sysmon = settingsOf("sysmon");
    for (const k of VOICE_ROWS) expect(appControlKind(VOICE, byKey(voice, k)), k).toBeUndefined();
    for (const k of SYSMON_ROWS) expect(appControlKind(SYSMON, byKey(sysmon, k)), k).toBeUndefined();
  });

  it("with pointlive on, change only Voice's speaking rate in place: every other row it names is a guard, text or a number", () => {
    labPointLive.value = true;
    const voice = settingsOf("voice");
    // Speaking rate is a number Voice holds to 0.5 to 2 (pointAppControls.ts NUMBER_RANGES): it steps.
    expect(VOICE_ROWS.filter((k) => appControlKind(VOICE, byKey(voice, k)))).toEqual(["rate"]);
    expect(appControlKind(VOICE, byKey(voice, "rate"))).toBe("number");
    // When it listens, when it sends and what it says aloud are held as guards; so is a line about the agent.
    for (const k of ["wake", "autoSend", "afterReply", "noiseGate", "speakReplies", "narrate"]) expect(heldReason(VOICE, byKey(voice, k)), k).toBe("guard");
  });

  it("with pointlive on, let Refresh every change in place and keep the pond lab a link", () => {
    labPointLive.value = true;
    const sysmon = settingsOf("sysmon");
    expect(appControlKind(SYSMON, byKey(sysmon, "refresh"))).toBe("select");
    expect(heldReason(SYSMON, byKey(sysmon, "labsPond"))).toBe("labs");
    expect(appControlKind(SYSMON, byKey(sysmon, "labsPond"))).toBeUndefined();
  });
});
