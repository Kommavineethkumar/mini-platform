// Stickers and stamps (Labs): one sticker per person, card and kind, put where it was pressed or in its own steady place,
// read card by card without redrawing cards that did not change, and gone with its card.
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { itemProblem, removalOf, type Entry, type Item } from "../src/model";
import {
  MAX_TILT, newSticker, peelText, putText, spotFor, stampsText, STICKER_NAME, stickerId, stickersLab, stickersOf, stickersText, STICKERS,
  STICKERS_SETTING, type StickerKind,
} from "../src/stickers";

const me = { id: "me", name: "Rico" };
const asha = { id: "asha", name: "Asha" };
const card = (id: string, text = id): Entry<Item> => ({ id, value: { t: "card", text, lane: "ideas", by: me, at: 1 } });
const stick = (c: string, kind: StickerKind, by: { id: string; name: string }, at = 1, id = stickerId(c, by.id, kind)): Entry<Item> =>
  ({ id, value: newSticker(c, kind, by, at) });

describe("stickers, the switch", () => {
  it("is Creative's own setting, off by default", () => {
    expect(manifest.settings.find((x) => x.key === STICKERS_SETTING)).toMatchObject({ type: "boolean", default: false, title: "Labs: Stickers and stamps" });
    expect(stickersLab({})).toBe(false);
    expect(stickersLab({ labsStickers: "yes" })).toBe(false);
    expect(stickersLab({ labsStickers: true })).toBe(true);
  });

  it("has three stickers and two stamps, each with a plain name", () => {
    expect([...STICKERS]).toEqual(["star", "heart", "question", "ship", "later"]);
    expect(STICKERS.map((k) => STICKER_NAME[k])).toEqual(["Star", "Heart", "Question", "Ship it", "Later"]);
  });
});

describe("storing a sticker", () => {
  it("accepts a new sticker and refuses one it cannot draw", () => {
    const ok = newSticker("c1", "star", me, 5);
    expect(itemProblem(ok)).toBeNull();
    expect(itemProblem({ ...ok, kind: "skull" })).toBe("Choose one of the stickers.");
    expect(itemProblem({ ...ok, x: 1.4 })).toBe("The sticker does not say where it sits on the card.");
    expect(itemProblem({ ...ok, tilt: MAX_TILT + 1 })).toBe("The sticker's tilt cannot be read.");
    expect(itemProblem({ ...ok, extra: 1 })).toBe("The sticker cannot be read.");
    expect(itemProblem({ ...ok, card: "" })).toBe("The sticker does not say which card it is on.");
  });

  it("lands in the same place on every screen, stickers near the top corner and stamps lower down, tilted left", () => {
    expect(spotFor("c1", "me", "star")).toEqual(spotFor("c1", "me", "star"));
    for (const c of ["a", "b", "c", "d", "e"]) {
      const s = spotFor(c, "asha", "heart");
      expect(s.x).toBeGreaterThanOrEqual(0.66);
      expect(s.y).toBeLessThanOrEqual(0.38);
      const st = spotFor(c, "asha", "ship");
      expect(st.y).toBeGreaterThanOrEqual(0.42);
      expect(st.tilt).toBeLessThan(0);
    }
  });

  it("goes where it was pressed, kept inside the card", () => {
    const s = newSticker("c1", "question", me, 5, { x: 0.3, y: 1.2 });
    expect([s.x, s.y]).toEqual([0.3, 0.94]);
    expect(Math.abs(s.tilt)).toBeLessThanOrEqual(MAX_TILT);
  });
});

describe("reading stickers", () => {
  it("lists each card's stickers oldest first, and only those stored under their own id", () => {
    const got = stickersOf([card("c1"), stick("c1", "ship", asha, 9), stick("c1", "star", me, 4), stick("c1", "heart", asha, 5, "k:other")], me.id);
    const list = got.get("c1") ?? [];
    expect(list.map((s) => [s.kind, s.mine])).toEqual([["star", true], ["ship", false]]);
    expect(stickersText(list)).toBe("Stickers: Star from you, Ship it from Asha");
  });

  it("keeps a card's list when nothing on it changed, so that card does not draw again", () => {
    const first = stickersOf([stick("c1", "star", me), stick("c2", "heart", asha)], me.id);
    const next = stickersOf([stick("c1", "star", me), stick("c2", "heart", asha), stick("c2", "later", me, 3)], me.id, first);
    expect(next.get("c1")).toBe(first.get("c1"));
    expect(next.get("c2")).not.toBe(first.get("c2"));
  });

  it("takes a card's stickers with it when the card is deleted", () => {
    const list = [card("c1"), card("c2"), stick("c1", "star", me), stick("c2", "heart", me)];
    expect(removalOf(list, "c1").map((e) => e.id).sort()).toEqual(["c1", stickerId("c1", "me", "star")]);
  });
});

describe("in words", () => {
  it("says what went on and came off", () => {
    expect(putText("star", "Hack week")).toBe("Put Star on Hack week");
    expect(putText("ship", "Hack week")).toBe("Stamped Ship it on Hack week");
    expect(peelText("later", "Hack week")).toBe("Took Later off Hack week");
  });

  it("lists the stamped cards in the summary, and nothing when no card is stamped", () => {
    const texts = new Map([["c1", "Hack week"], ["c2", "Book\nclub"]]);
    const got = stickersOf([stick("c1", "ship", me), stick("c2", "later", asha), stick("c2", "star", me)], me.id);
    expect(stampsText(got, (id) => texts.get(id))).toBe("\n## Stamps\n\n### Stamped Ship it\n\n- Hack week\n\n### Stamped Later\n\n- Book club\n");
    expect(stampsText(stickersOf([stick("c1", "star", me)], me.id), (id) => texts.get(id))).toBe("");
  });
});
