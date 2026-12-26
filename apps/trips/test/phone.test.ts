import { describe, expect, it } from "vitest";
import { telOf } from "../src/phone";

describe("a phone number that can be called", () => {
  it.each([
    ["+39 055 123 4567", "tel:+390551234567"], ["(212) 555-0142", "tel:2125550142"], ["055/123.45.67", "tel:0551234567"], [" 112 ", "tel:112"],
    ["+44 (0)20 7946 0018", "tel:+442079460018"], ["+39 055 123\u20114567", "tel:+390551234567"],
  ])("reads %s", (typed, link) => { expect(telOf(typed)).toBe(link); });
  it.each(["", "12", "ask at the desk", "+39 055 1, ext. 12", "055 123456, 055 654321", "055 1234567 / 055 7654321", "*#06#", "1+2 345", "javascript:1"])("leaves “%s” to be read", (typed) => { expect(telOf(typed)).toBeUndefined(); });
});
