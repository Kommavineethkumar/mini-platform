// Letters as wide as they are tall: Chinese, Japanese, Korean, full-width forms and emoji. They must fit where narrow ones do.
import { describe, expect, it } from "vitest";
import { cardSvg, CATALOG, type CardFace } from "../src/index";
import { wrap } from "../src/wrap";

const wide = (c: string): boolean => (c.codePointAt(0) ?? 0) > 0x1100;
const measure = (t: string, size: number, weight: number): number => [...t].reduce((n, c) => n + (wide(c) ? 1 : 0.56), 0) * size * (weight > 500 ? 1.05 : 1);
const card = (more: Partial<CardFace>): CardFace => ({ as: "part", id: "a", kind: "part", title: "注文", ...more }) as CardFace;
const texts = (svg: string) => [...svg.matchAll(/<text ([^>]*)>([^<]*)</g)].map(([, raw, t]) => ({ t, ...Object.fromEntries([...raw.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]])) }) as { t: string } & Record<string, string>);

describe("wide letters", () => {
  it.each([["counter", { a: "八千四百万件", b: "八千四百万件" }], ["sign", { text: "注文移行計画確認" }], ["sign", { text: "🚚🚚🚚🚚" }], ["calendar", { day: "十四日" }]])("fit in the display of a %s", (is, values) => {
    for (const square of [false, true]) {
      const svg = CATALOG[is].draw({ is, ...values }, square), room = [...svg.matchAll(/<rect [^>]*width="(\d+)"/g)].map((m) => Number(m[1]));
      for (const { t, "font-size": size } of texts(svg)) expect(measure(t, Number(size), 700), `${t} in ${room}`).toBeLessThanOrEqual(Math.max(...room.filter((w) => w > 50)));
    }
  });
  it("fit on the tag, smaller if need be, and are cut only when they still would not", () => {
    for (const tag of ["データ保存場所の一覧表です注文", "변환단계", "数据格式转换步骤说明文字一二三四"]) {
      const t = texts(cardSvg(card({ tag }), { w: 180 }, measure, { font: "Inter" }).svg).find((x) => x.x === "20" && x.y === "27");
      expect(t?.t.replace("…", "").length).toBeGreaterThan(2);
      expect(Number(t?.["font-size"])).toBeGreaterThanOrEqual(10);
      expect(20 + measure(t?.t ?? "", Number(t?.["font-size"]), 600)).toBeLessThanOrEqual(168);
    }
    expect(cardSvg(card({ tag: "Data store" }), { w: 180 }, measure, { font: "Inter" }).svg).toContain('font-size="13.5" font-weight="600" fill="#17181c">Data store<');
  });
  it("never cuts an emoji in half", () => {
    const family = "👨‍👩‍👧", svg = CATALOG.sign.draw({ is: "sign", text: family.repeat(9) }, false);
    expect(texts(svg)[0].t).toBe(family.repeat(8));
    expect(cardSvg(card({ title: family.repeat(8) }), { w: 180 }, measure, { font: "Inter" }).svg).toContain(`>${family.repeat(6)}<`);
  });
});

describe("breaking a line of wide letters", () => {
  const by = (t: string) => [...t].reduce((n, c) => n + (wide(c) ? 10 : 6), 0);
  it("fills the line, also after a word in another script", () => { expect(wrap("ES へ注文を移す計画", 62, by)).toEqual(["ES へ注文を", "移す計画"]); });
  it("starts no line with a full stop or a closing bracket, and ends none with an opening one", () => {
    expect(wrap("注文を移す。次に進む", 50, by)).toEqual(["注文を移", "す。次に進", "む"]);
    expect(wrap("注文を移（計画）", 50, by)).toEqual(["注文を移", "（計画）"]);
  });
  it("keeps Korean words whole", () => { expect(wrap("주문을 옮기는 계획", 50, by)).toEqual(["주문을", "옮기는", "계획"]); });
  it("loses no letter", () => { const t = "データベースから検索エンジンへ、データを移動する「計画」です。"; expect(wrap(t, 45, by).join("")).toBe(t); });
});
