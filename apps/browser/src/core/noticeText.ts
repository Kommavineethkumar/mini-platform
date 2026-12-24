// Say no to cookie notices (Labs, `labsNotices`; docs/design/cookie-notices.md): what it says to the person.

/** Why a notice was left: no way to say no in it, the press didn't close it, Mini wasn't sure, or the person took it over. */
export type LeftWhy = "nochoice" | "stuck" | "unsure" | "yours";

export const SAID_NO = "Mini said no to cookies here";
/** What Site information says about a notice Mini left. Nothing for one the person answered. */
export function leftWords(why: LeftWhy | undefined): string | null {
  switch (why) {
    case "nochoice": return "This site’s cookie notice has no plain way to say no, so Mini left it for you.";
    case "stuck": return "This site’s cookie notice didn’t close when Mini said no. It’s yours to answer.";
    case "unsure": return "Mini wasn’t sure about this site’s cookie settings, so it left them for you.";
    default: return null;
  }
}
export const answeredWords = (n: number): string => (n === 1 ? "Mini has answered 1 notice so far." : `Mini has answered ${n.toLocaleString()} notices so far.`);
