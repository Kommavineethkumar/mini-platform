// "Call the bank 15 min": a length at the end of the words is how long it takes. Only one that can be nothing else: a number with
// min or hours after it, and not one that says when ("in 10 min") or belongs to the words before it ("the first 5 minutes"). Pure.
const MINUTES = "([1-9]\\d{0,2}) ?(?:min|mins|minutes?)", HOURS = "(\\d(?:\\.\\d{1,2})?) ?(?:h|hrs?|hours?)";
const AT = new RegExp(`^(.*?\\S)[\\s,]+(for )?(?:${MINUTES}|${HOURS}(?:(?: and)? ?${MINUTES})?|(half an hour)|(an hour))\\.?$`, "i");
/** Words before a length that make it something other than how long the item takes. */
const ABOUT = /(?:\b(?:in|every|after|within|before|by|until|till|to|or|and|from|than|under|over|about|the|a|an|of|last|first|next|past|each|per|another|extra|at|\d+)|[-–/+&])$/i;
/** Longer than a working day is about something else: "Open 24 hours". */
const MOST = 480;

/** The words without the length, and the length in minutes; null when they end in none. */
export function typedLength(text: string): { words: string; minutes: number } | null {
  const m = AT.exec(text.trim());
  if (!m?.[1] || ABOUT.test(m[1])) return null;
  const minutes = m[6] ? 30 : m[7] ? 60 : Math.round(Number(m[4] ?? 0) * 60) + Number(m[3] ?? m[5] ?? 0);
  if (minutes < 1 || minutes > MOST) return null;
  return { words: m[1].replace(/[\s,]+$/, ""), minutes };
}
