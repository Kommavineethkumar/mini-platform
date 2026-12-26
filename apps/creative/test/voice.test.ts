// Hear live sessions calmly (Labs): the one voice's rules as plain code. Alerts at once, answers promptly, other people's
// news spaced out, folded and held while typing; how much news to hear; what Recently said keeps; and what counts as news
// between two boards.
import { describe, expect, it } from "vitest";
import { boardOf, type Entry, type Item } from "../src/model";
import {
  addedFold, boardNews, createVoice, crowdText, GAP_MS, HISTORY, namesText, readHear, seenOf, STATUS_GAP_MS, TYPING_QUIET_MS,
  voiceLab, WHILE_YOU_WROTE, writeHear, type Spoken, type VoiceClock,
} from "../src/voice";

function fakeClock() {
  let now = 0;
  let timers: { at: number; f: () => void; id: number }[] = [];
  let next = 1;
  const clock: VoiceClock = {
    now: () => now,
    later(f, ms) { const id = next++; timers.push({ at: now + ms, f, id }); return () => { timers = timers.filter((t) => t.id !== id); }; },
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift();
      now = t.at;
      t.f();
    }
    now = end;
  };
  return { clock, advance };
}

function voiceWithEar() {
  const { clock, advance } = fakeClock();
  const v = createVoice(clock);
  const heard: Spoken[] = [];
  v.on((s) => { if (s) heard.push(s); });
  return { v, heard, advance, words: () => heard.map((h) => h.text) };
}

describe("the voice", () => {
  it("says an alert at once, in the assertive region", () => {
    const { v, heard } = voiceWithEar();
    v.say({ text: "Time is up", level: "alert" });
    expect(heard).toEqual([{ region: "assertive", text: "Time is up", seq: 1 }]);
  });

  it("answers the person's own actions promptly, one after another", () => {
    const { v, words, advance } = voiceWithEar();
    v.say({ text: "Voted for Coffee, 1 vote" });
    v.say({ text: "Moved to Done." });
    expect(words()).toEqual(["Voted for Coffee, 1 vote"]);
    advance(STATUS_GAP_MS);
    expect(words()).toEqual(["Voted for Coffee, 1 vote", "Moved to Done."]);
  });

  it("folds news of one kind in one place into one line while it waits", () => {
    const { v, words, advance } = voiceWithEar();
    v.say({ text: "Asha added a card to Ideas: Coffee", level: "news", topic: "added", who: "Asha", where: "Ideas", fold: addedFold });
    expect(words()).toEqual(["Asha added a card to Ideas: Coffee"]);
    v.say({ text: "Ben added a card to Ideas: Tea", level: "news", topic: "added", who: "Ben", where: "Ideas", fold: addedFold });
    v.say({ text: "Asha added a card to Ideas: Cake", level: "news", topic: "added", who: "Asha", where: "Ideas", fold: addedFold });
    advance(GAP_MS - 1);
    expect(words()).toHaveLength(1);
    advance(1);
    expect(words()[1]).toBe("Ben and Asha added 2 cards to Ideas");
  });

  it("keeps news in different places apart, and spaces it out", () => {
    const { v, words, advance } = voiceWithEar();
    v.say({ text: "a", level: "news", topic: "added", where: "Ideas", fold: addedFold, who: "Asha" });
    v.say({ text: "b", level: "news", topic: "added", where: "Risks", fold: addedFold, who: "Asha" });
    v.say({ text: "c", level: "news", topic: "added", where: "Ideas", fold: addedFold, who: "Ben" });
    advance(GAP_MS);
    advance(GAP_MS);
    expect(words()).toEqual(["a", "b", "c"]);
  });

  it("says a crowd of news as one line, and keeps the detail for Recently said", () => {
    const { v, words, advance } = voiceWithEar();
    v.say({ text: "first", level: "news" });
    for (const [i, who] of ["Asha", "Ben", "Cy", "Di"].entries()) v.say({ text: `n${i}`, level: "news", topic: `t${i}`, who });
    advance(GAP_MS);
    expect(words()).toEqual(["first", crowdText(4, ["Asha", "Ben", "Cy", "Di"])]);
    const history = v.history();
    expect(history[0]?.text).toBe(crowdText(4, ["Asha", "Ben", "Cy", "Di"]));
    expect(history.filter((h) => !h.heard).map((h) => h.text).sort()).toEqual(["n0", "n1", "n2", "n3"]);
  });

  it("holds news while the person types, then says it with a word that it waited", () => {
    const { v, words, advance } = voiceWithEar();
    v.typing();
    v.say({ text: "Asha added a card to Ideas: Coffee", level: "news", topic: "added", who: "Asha", where: "Ideas", fold: addedFold });
    advance(TYPING_QUIET_MS - 500);
    v.typing();
    advance(TYPING_QUIET_MS - 1);
    expect(words()).toEqual([]);
    advance(1);
    expect(words()).toEqual([`${WHILE_YOU_WROTE}Asha added a card to Ideas: Coffee`]);
  });

  it("never holds an answer or an alert for typing", () => {
    const { v, words } = voiceWithEar();
    v.typing();
    v.say({ text: "Saved Coffee" });
    v.say({ text: "Time is up", level: "alert" });
    expect(words()).toEqual(["Saved Coffee", "Time is up"]);
  });

  it("does not say the same news twice in a row", () => {
    const { v, words, advance } = voiceWithEar();
    v.say({ text: "Asha reacted", level: "news" });
    advance(GAP_MS);
    v.say({ text: "Asha reacted", level: "news" });
    advance(GAP_MS);
    expect(words()).toEqual(["Asha reacted"]);
    expect(v.history().map((h) => h.heard)).toEqual([false, true]);
  });

  it("hears only what is about the person, or no news, when they choose", () => {
    const { v, words, advance } = voiceWithEar();
    v.setHear("mine");
    v.say({ text: "Asha added a card", level: "news" });
    v.say({ text: "Ben voted for your card: Coffee", level: "news", aboutMe: true });
    advance(GAP_MS);
    expect(words()).toEqual(["Ben voted for your card: Coffee"]);
    v.setHear("none");
    v.say({ text: "Ben voted for your card: Tea", level: "news", aboutMe: true });
    v.say({ text: "Moved to Done." });
    advance(GAP_MS);
    expect(words()).toEqual(["Ben voted for your card: Coffee", "Moved to Done."]);
    expect(v.history().filter((h) => !h.heard).map((h) => h.text)).toEqual(["Ben voted for your card: Tea", "Asha added a card"]);
  });

  it("keeps the newest lines, newest first", () => {
    const { v } = voiceWithEar();
    for (let i = 0; i < HISTORY + 5; i++) v.say({ text: `alert ${i}`, level: "alert" });
    expect(v.history()).toHaveLength(HISTORY);
    expect(v.history()[0]?.text).toBe(`alert ${HISTORY + 4}`);
  });

  it("ignores empty words", () => {
    const { v, heard } = voiceWithEar();
    v.say({ text: "  " });
    expect(heard).toEqual([]);
    expect(v.history()).toEqual([]);
  });
});

describe("names and the lab", () => {
  it("names people the way a person would", () => {
    expect(namesText([])).toBe("Someone");
    expect(namesText(["Asha", "Asha"])).toBe("Asha");
    expect(namesText(["Asha", "Ben"])).toBe("Asha and Ben");
    expect(namesText(["Asha", "Ben", "Cy"])).toBe("Asha, Ben and Cy");
    expect(namesText(["Asha", "Ben", "Cy", "Di"])).toBe("4 people");
  });

  it("is on only when the setting is exactly true", () => {
    expect(voiceLab({ labsVoice: true })).toBe(true);
    expect(voiceLab({ labsVoice: "true" })).toBe(false);
    expect(voiceLab(undefined)).toBe(false);
  });

  it("keeps how much to hear on this device, everything when unknown", () => {
    const store = new Map<string, string>();
    const s = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
    expect(readHear(s)).toBe("all");
    writeHear("mine", s);
    expect(readHear(s)).toBe("mine");
    store.set("creative.voice.hear", "loud");
    expect(readHear(s)).toBe("all");
  });
});

describe("news between two boards", () => {
  const me = { id: "me", name: "Rico" };
  const asha = { id: "asha", name: "Asha" };
  const card = (id: string, text: string, lane: string, by = asha): Entry<Item> => ({ id, value: { t: "card", text, lane, by, at: 1 } });
  const vote = (id: string, cardId: string, by = asha): Entry<Item> => ({ id, value: { t: "vote", card: cardId, by, at: 2 } });
  const board = (rows: Entry<Item>[]) => boardOf(rows, "brainstorm", me.id);

  it("tells cards other people add, move and take off, and leaves my own out", () => {
    const before = seenOf(board([card("c1", "Coffee", "ideas"), card("c2", "Tea", "ideas"), card("m1", "Mine", "ideas", me)]));
    const after = board([card("c1", "Coffee", "shortlist"), card("c3", "Cake", "ideas"), card("m1", "Mine", "ideas", me), card("m2", "Mine too", "ideas", me)]);
    const news = boardNews(before, after, me);
    expect(news.map((n) => n.topic)).toEqual(["added", "moved", "removed"]);
    expect(news[0]?.text).toBe("Asha added a card to Ideas: Cake");
    expect(news[1]?.text).toBe("A card moved to Shortlist: Coffee");
    expect(news[2]?.text).toBe("A card was taken off the board: Tea");
  });

  it("tells votes by other people once they are shown, and says when a vote is for my card", () => {
    const before = seenOf(board([card("c1", "Coffee", "ideas"), card("m1", "Mine", "ideas", me)]));
    const rows = [card("c1", "Coffee", "ideas"), card("m1", "Mine", "ideas", me), vote("v1", "c1"), vote("v2", "m1"), vote("v3", "c1", me)];
    const news = boardNews(before, board(rows), me);
    expect(news.map((n) => [n.topic, n.aboutMe ?? false])).toEqual([["voted", false], ["voted-mine", true]]);
    expect(boardNews(before, board(rows), me, { veiled: true })).toEqual([]);
  });

  it("leaves out the card the keyboard is on", () => {
    const before = seenOf(board([card("c1", "Coffee", "ideas")]));
    const after = board([card("c1", "Coffee", "shortlist")]);
    expect(boardNews(before, after, me, { current: "c1" })).toEqual([]);
  });
});
