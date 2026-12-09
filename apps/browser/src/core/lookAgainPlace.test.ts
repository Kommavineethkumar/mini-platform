// Look again on the way back to a place: the words the return says, and when "you were here" was.
import { describe, expect, it } from "vitest";
import { CHURN_VISITS, type Snapshot } from "./lookAgain";
import { baselineSince, quietState, returnLabel, returnQuietText, returnTitle } from "./lookAgainPlace";

const DAY = 86_400_000;
const now = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
const v = (text: string, at: number, seen = at) => ({ text, at, seen });

describe("returnLabel and returnTitle", () => {
  it("count added, removed and changed passages together", () => {
    expect(returnLabel({ added: 1, removed: 1 })).toBe("Changed since you were here: 2 passages");
    expect(returnLabel({ added: 0, removed: 0, changed: 1 })).toBe("Changed since you were here: 1 passage");
    expect(returnLabel({ added: 2, removed: 1, changed: 1 })).toBe("Changed since you were here: 4 passages");
  });
  it("say when in words that read as a sentence", () => {
    expect(returnTitle({ added: 2, removed: 0, since: now - 2 * DAY }, now)).toBe("Changed since you were here on Sun: 2 passages");
    expect(returnTitle({ added: 1, removed: 0, since: now - DAY }, now)).toBe("Changed since you were here yesterday: 1 passage");
    expect(returnTitle({ added: 1, removed: 0, since: now - 3_600_000 }, now)).toMatch(/^Changed since you were here at 9:00/);
    expect(returnTitle({ added: 1, removed: 0, since: now - 20 * DAY }, now)).toMatch(/^Changed since you were here on \S+ \S+: 1 passage$/);
  });
});

describe("returnQuietText", () => {
  it("says nothing changed since the time, or that the page churns", () => {
    expect(returnQuietText("same", now - DAY, now)).toBe("Nothing changed since you were here yesterday.");
    expect(returnQuietText("same", now - 2 * DAY, now)).toBe("Nothing changed since you were here on Sun.");
    expect(returnQuietText("churn", now - DAY, now)).toBe("This page changes on every visit, so Mini doesn’t show its changes.");
  });
});

describe("baselineSince and quietState", () => {
  it("is the pending baseline's last sight, else the latest reading's", () => {
    const plain: Snapshot = { url: "news.example/a", latest: v("a", now - 3 * DAY, now - DAY) };
    expect(baselineSince(plain)).toBe(now - DAY);
    const pending: Snapshot = { url: "news.example/a", latest: v("b", now - DAY), prev: v("a", now - 5 * DAY, now - 4 * DAY), pending: true };
    expect(baselineSince(pending)).toBe(now - 4 * DAY);
    const seen: Snapshot = { url: "news.example/a", latest: v("b", now - DAY), prev: v("a", now - 5 * DAY, now - 4 * DAY) };
    expect(baselineSince(seen)).toBe(now - DAY);
  });
  it("a page that churns is said as such", () => {
    expect(quietState(undefined)).toBe("same");
    expect(quietState({ url: "x", latest: v("a", now), streak: CHURN_VISITS })).toBe("churn");
    expect(quietState({ url: "x", latest: v("a", now), streak: 1 })).toBe("same");
  });
});
