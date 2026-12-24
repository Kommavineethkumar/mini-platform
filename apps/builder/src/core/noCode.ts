// The no-code view (Builder setting `labsNoCode`, off by default; design: docs/design/builder-no-code.md, Part 4). Someone who
// turns it on gets the ways to change an app by hand, and the calmer chat around them, without finding each Labs switch. The
// switches keep working on their own while it is off. Builder reads every Labs setting through `withNoCode`.
import { ASK_SETTING } from "./askabout";
import { COMPARE_SETTING } from "./compare";
import { IDEAS_SETTING } from "./ideas";
import { LINE_UP_SETTING } from "./lineUp";
import { LOOK_SETTING } from "./look";
import { PICTURES_SETTING } from "./pictures";
import { POINT_SETTING } from "./point";
import { WORDS_SETTING } from "./words";

/** The Builder setting that turns the no-code view on. */
export const NO_CODE_SETTING = "labsNoCode";

/** What the no-code view brings with it. */
export const NO_CODE_BRINGS: readonly string[] = [
  POINT_SETTING, WORDS_SETTING, LOOK_SETTING, COMPARE_SETTING, IDEAS_SETTING, LINE_UP_SETTING, ASK_SETTING, PICTURES_SETTING,
];

type Settings = Record<string, unknown> | undefined | null;

export function noCodeOn(settings: Settings): boolean {
  return settings?.[NO_CODE_SETTING] === true;
}

/** The settings with everything the no-code view brings turned on; the same settings while it is off. */
export function withNoCode<S extends Settings>(settings: S): S {
  if (!noCodeOn(settings)) return settings;
  return { ...settings, ...Object.fromEntries(NO_CODE_BRINGS.map((key) => [key, true])) } as S;
}
