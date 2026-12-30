// What is kept for a PDF with a long name in a script that is not Latin. The host refuses a name of more than 512 bytes, and an escaped
// letter of Hindi or Chinese takes nine of them: drawings, excerpts and forms of such a PDF could never be kept.
import { describe, expect, it } from "vitest";
import { citeKeyOf } from "../src/cite/kept";
import { DrawStore, type DrawKv } from "../src/draw/store";
import { shapeOf } from "../src/draw/marks";
import { drawKey } from "../src/draw/key";
import { documentKey, FillStore, type FillKv } from "../src/fill/store";
import { learnKey } from "../src/learn/steps";
import { passKey, pathOf } from "../src/passon/model";
import { loadStudies, pathOfKey } from "../src/study/library";
import { addExcerpt, EMPTY_STUDY, studyKey, writeStudy } from "../src/study/model";
import { recallKey } from "../src/study/recall";

const WS = "local:ws_1f0c2b7e", bytes = (s: string) => new TextEncoder().encode(s).length;
/** A workspace's storage that takes what the host takes (crates/mini-caps/src/kv.rs). */
function host() {
  const m = new Map<string, unknown>(), ok = (k: string) => { if (!k || bytes(k) > 512) throw Object.assign(new Error("`key` must be 1–512 bytes"), { code: "invalid_input" }); };
  const kv = {
    get: async (k: string) => { ok(k); return structuredClone(m.get(k)) as never; }, set: async (k: string, v: unknown) => { ok(k); m.set(k, structuredClone(v)); }, delete: async (k: string) => { ok(k); m.delete(k); },
    compareExchange: async (k: string, was: unknown, next: unknown) => { ok(k); if (JSON.stringify(m.get(k)) !== JSON.stringify(was)) return false; if (next === undefined) m.delete(k); else m.set(k, structuredClone(next)); return true; },
    getPrefix: async (p = "") => [...m].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value })) as never, list: async (p = "") => [...m.keys()].filter((k) => k.startsWith(p)),
  };
  return { m, kv };
}
const HINDI = "दस्तावेज़/किराये के समझौते २०२६/मकान मालिक और किरायेदार के बीच अंतिम समझौता.pdf";
const TWIN = "दस्तावेज़/किराये के समझौते २०२६/मकान मालिक और किरायेदार के बीच पहला समझौता.pdf";
const DEEP = `${"資料/契約書/".repeat(30)}最終版.pdf`;

describe("a PDF with a long name in another script", () => {
  it("keeps what is drawn on it", async () => {
    const { kv } = host(), store = new DrawStore(kv as DrawKv, WS), mark = shapeOf("box", 1, { colour: "red", width: 2 }, { x: 10, y: 10 }, { x: 60, y: 60 });
    expect(await store.keep(HINDI, [], [mark])).toBe("yes");
    expect((await store.load(HINDI)).marks).toEqual([mark]);
    expect((await store.load(TWIN)).marks).toEqual([]);
    expect(await store.keep(DEEP, [], [mark])).toBe("yes");
  });
  it("keeps a form as far as it is filled in, apart from another PDF's in the same folder", async () => {
    const { kv } = host(), store = new FillStore(kv as unknown as FillKv, WS), print = "9f86d081884c7d659a2feaa0c55ad015";
    const [a, b] = [documentKey(HINDI, "", print, 48_213), documentKey(TWIN, "", "0cc175b9c0f1b6a831c399e269772661", 9_120)];
    expect(await store.keepDraft(a, { values: { name: "Asha" }, items: [] })).toBe(true);
    expect((await store.draft(a, {}))?.filled.values).toEqual({ name: "Asha" });
    expect(await store.draft(b, {})).toBeNull();
    const deep = [1, 2].map((n) => documentKey(`${"資料/契約書/".repeat(30)}${n}.pdf`, "", print, n));
    expect(deep[0]).not.toBe(deep[1]);
    expect(await store.keepDraft(deep[0] as string, { values: { a: "1" }, items: [] })).toBe(true);
    expect(await store.draft(deep[1] as string, {})).toBeNull();
  });
  it("keeps its excerpts, and All PDFs and Notes still name it", async () => {
    const { kv, m } = host(), key = studyKey(WS, HINDI);
    await kv.set(key, writeStudy(addExcerpt(EMPTY_STUDY, { page: 1, quote: "किराया", rects: [], rot: 0, chapter: "" }, "x0123456789", 1)));
    expect(m.size).toBe(1);
    expect(pathOfKey(key, WS)).toBe(HINDI);
    expect((await loadStudies(kv, WS)).map((d) => d.path)).toEqual([HINDI]);
    expect(pathOf(passKey(WS, HINDI), WS)).toBe(HINDI);
  });
  it("never passes what the host takes, and a name that fitted is the one it was", () => {
    for (const key of [drawKey, studyKey, recallKey, passKey, learnKey, citeKeyOf]) {
      for (const path of [HINDI, TWIN, DEEP, `${"a b/".repeat(200)}c.pdf`]) expect(bytes(key(WS, path))).toBeLessThanOrEqual(512);
      expect(new Set([HINDI, TWIN, DEEP, `${DEEP.slice(0, -4)}2.pdf`].map((p) => key(WS, p))).size).toBe(4);
      expect(key(WS, "papers/é & 1.pdf").endsWith(`${encodeURIComponent(WS)}:papers%2F%C3%A9%20%26%201.pdf`)).toBe(true);
    }
    expect(documentKey("papers/é.pdf", "", "ab", 3)).toBe(encodeURIComponent("papers/é.pdf#ab#3"));
  });
});
