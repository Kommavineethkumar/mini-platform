// The first day a line of a page names, for a recipe that puts it in Schedule (../recipes.ts). Only what can be read one way: a year
// first ("2027-03-12") or a month by its name ("12 March 2027", "Mar 12"). "12/03" is another day in another country, so it is left.
// Pure, and without Intl: a worker reads it too.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NAME = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?", YEAR = "(?:,?\\s+(\\d{4}))?(?![\\d:])";
const FORMS: readonly [RegExp, (m: RegExpExecArray) => [year: number | undefined, month: number, day: number]][] = [
  [/(?<![\d/.-])(\d{4})-(\d{2})-(\d{2})(?!\d)/, (m) => [Number(m[1]), Number(m[2]), Number(m[3])]],
  [new RegExp(`(?<![\\d:.,/])${DAY}\\s+(?:of\\s+)?${NAME}(?![\\p{L}])${YEAR}`, "iu"), (m) => [m[3] ? Number(m[3]) : undefined, monthOf(m[2]), Number(m[1])]],
  [new RegExp(`(?<!\\p{L})${NAME}\\s+${DAY}(?!\\d)${YEAR}`, "iu"), (m) => [m[3] ? Number(m[3]) : undefined, monthOf(m[1]), Number(m[2])]],
];
const monthOf = (name: string | undefined): number => MONTHS.indexOf((name ?? "").slice(0, 3).toLowerCase()) + 1;
const two = (n: number): string => String(n).padStart(2, "0");
/** How far ahead a day still is one to go to. */
const YEARS = 3;

/** `YYYY-MM-DD`, today or later; undefined when the text names no such day. A day without a year is the next one there is. */
export function dayIn(text: string, now: number): string | undefined {
  const t = new Date(now), today = `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())}`;
  let best: { at: number; day: string } | undefined;
  for (const [form, read] of FORMS) {
    const all = new RegExp(form.source, `${form.flags}g`);
    for (let m = all.exec(text); m; m = all.exec(text)) {
      if (/(?:^|\s)may(?:\s|$)/.test(m[0])) continue; // "you may 2"
      const [year, month, day] = read(m);
      const found = (year === undefined ? [t.getFullYear(), t.getFullYear() + 1] : [year]).flatMap((y) => {
        const d = new Date(y, month - 1, day), key = `${y}-${two(month)}-${two(day)}`;
        return month >= 1 && d.getMonth() === month - 1 && d.getDate() === day && y <= t.getFullYear() + YEARS && key >= today ? [key] : [];
      })[0];
      if (found && (!best || m.index < best.at)) best = { at: m.index, day: found };
    }
  }
  return best?.day;
}
