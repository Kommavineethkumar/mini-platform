// The no-code view (Builder setting `labsNoCode`, on by default; design: docs/design/builder-no-code.md, Part 4). Someone who
// turns it on gets the ways to change an app by hand, and the calmer chat around them, without finding each Labs switch. A tool
// whose own switch a person moved keeps that choice, on or off. Builder reads every Labs setting through `withNoCode`, and
// Settings › Labs reads the same rule (`comesWith` in ui/shell/src/state/labs.ts).
import { ASK_SETTING } from "./askabout";
import { COMPARE_SETTING } from "./compare";
import { IDEAS_SETTING } from "./ideas";
import { LINE_UP_SETTING } from "./lineUp";
import { LOOK_SETTING } from "./look";
import { POINT_SETTING } from "./point";
import { WORDS_SETTING } from "./words";

/** The Builder setting that turns the no-code view on. */
export const NO_CODE_SETTING = "labsNoCode";

/** What the no-code view brings with it. Their settings have no default in the manifest, so "no choice yet" is not "off". */
export const NO_CODE_BRINGS: readonly string[] = [
  POINT_SETTING, WORDS_SETTING, LOOK_SETTING, COMPARE_SETTING, IDEAS_SETTING, LINE_UP_SETTING, ASK_SETTING,
];

type Settings = Record<string, unknown> | undefined | null;

export function noCodeOn(settings: Settings): boolean {
  return settings?.[NO_CODE_SETTING] === true;
}

/** The settings with what the no-code view brings turned on, except a tool the person switched; the same settings while it is off. */
export function withNoCode<S extends Settings>(settings: S): S {
  if (!noCodeOn(settings)) return settings;
  return { ...settings, ...Object.fromEntries(NO_CODE_BRINGS.filter((key) => typeof settings?.[key] !== "boolean").map((key) => [key, true])) } as S;
}
