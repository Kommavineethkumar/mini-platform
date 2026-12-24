// How long Do Not Disturb is asked for in words ("30 min", "for 1 hour 30", "until 6pm"), after the setting's name. Pure.
import { dndEndText } from "../../state/proactiveModel";
import { lengthSaid } from "./quickAdd";
import type { SettingOption } from "./settingWords";

const MINUTE = 60_000, DAY = 86_400_000;
/** Longer than this is not "for a time": it is turned off by hand. */
const LONGEST = DAY;
const NUM = "(\\d{1,4}(?:[.,]\\d{1,2})?|an?|half an?)";
const HOURS = "(?:h|hr|hrs|hour|hours)", MINUTES = "(?:m|min|mins|minute|minutes)";
const LENGTH = new RegExp(`^(?:for )?(?:${NUM} ?${HOURS}(?: (?:and )?(\\d{1,2})(?: ?${MINUTES})?|(\\d{1,2})(?: ?${MINUTES})?)?|(\\d{1,4})(?: ?${MINUTES})?)$`);
const CLOCK = /^(?:until|till|to) (\d{1,2})(?:[:.](\d{2}))? ?(am|pm)?$/;
/** The start of one: "for", "until 6:", "30 mi", "half an". */
const STARTED = /^(?:for|until|till)(?: \d{0,2}(?::\d?)?)?$|^(?:for )?(?:\d{1,4} ?(?:mi|minu|minut|ho|hou)|an?|half(?: an?)?)$/;

const amount = (s: string): number => (s === "a" || s === "an" ? 1 : s.startsWith("half") ? 0.5 : Number(s.replace(",", ".")));

const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "ms:<length>" counts from the press; "until:<time>" is a moment. */
export function dndTyped(rest: string, now: number): SettingOption | null | "more" {
  const l = LENGTH.exec(rest);
  if (l) {
    const minutes = Math.round(l[1] ? amount(l[1]) * 60 + Number(l[2] ?? l[3] ?? 0) : Number(l[4]));
    if (minutes < 1 || minutes * MINUTE > LONGEST) return null;
    return { value: `ms:${minutes * MINUTE}`, label: lengthSaid(minutes), said: `On for ${lengthSaid(minutes)}` };
  }
  const c = CLOCK.exec(rest);
  if (c) {
    const h = Number(c[1]), m = Number(c[2] ?? 0), half = c[3];
    if (m > 59 || (half ? h < 1 || h > 12 : h > 23)) return null;
    const d = new Date(now);
    const at = (hour: number, day = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + day, hour, m).getTime();
    // Without am or pm, the next time the clock shows it.
    const hours = half ? [(h % 12) + (half === "pm" ? 12 : 0)] : h > 12 || h === 0 ? [h] : [h % 12, (h % 12) + 12];
    const until = hours.flatMap((x) => [at(x), at(x, 1)]).filter((t) => t > now).sort((a, b) => a - b)[0];
    if (until === undefined) return null;
    const words = dndEndText(until, now);
    return { value: `until:${until}`, label: upper(words), said: `On ${words}` };
  }
  return STARTED.test(rest) ? "more" : null;
}
