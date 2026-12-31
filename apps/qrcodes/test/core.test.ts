import { describe, expect, it } from "vitest";
import { asKind, asLink, type Code, contentOf, detailOf, fieldsFor, fileName, type Fields, findByName, isBlank, type Kind, KINDS, MAX_BYTES, nameFor, newCode, readCode, rowOf, rupees, search } from "../src/core";

const says = (kind: Kind, f: Fields) => { try { contentOf(kind, f); return ""; } catch (e) { return (e as { message: string }).message; } };

describe("what goes in a code", () => {
  it("keeps a link or text as it is", () => {
    expect(contentOf("text", { text: "  https://example.com/a?b=1&c=ü \n" })).toBe("https://example.com/a?b=1&c=ü");
    expect(contentOf("text", { text: "one\ntwo" })).toBe("one\ntwo");
    expect(says("text", { text: "  " })).toBe("Enter a link or some text.");
  });
  it("escapes a Wi-Fi name and password, and keeps the password's spaces", () => {
    expect(contentOf("wifi", { network: 'Ca;fé, "9":\\', password: " p;a:ss\\w,o\"rd " })).toBe('WIFI:T:WPA;S:Ca\\;fé\\, \\"9\\"\\:\\\\;P: p\\;a\\:ss\\\\w\\,o\\"rd ;;');
    expect(contentOf("wifi", { network: "Old", password: "abcde", security: "wep" })).toBe("WIFI:T:WEP;S:Old;P:abcde;;");
    expect(contentOf("wifi", { network: "Open", password: "left over", security: "none" })).toBe("WIFI:T:nopass;S:Open;;");
  });
  it("says what a Wi-Fi network still needs", () => {
    expect(says("wifi", { password: "12345678" })).toBe("Enter the name of the Wi-Fi network.");
    expect(says("wifi", { network: "Home" })).toBe("Enter the Wi-Fi password, or choose “No password”.");
    expect(says("wifi", { network: "Home", password: "1234567" })).toContain("8 to 63 characters");
    expect(says("wifi", { network: "Home", password: "z".repeat(64) })).toContain("8 to 63 characters");
    expect(says("wifi", { network: "Home", password: "ab".repeat(32) })).toBe("");
    expect(says("wifi", { network: "é".repeat(17), password: "12345678" })).toContain("at most 32");
    expect(says("wifi", { network: "Home", password: "1234\n5678" })).toContain("line break");
  });
  it("writes a contact card with the marks in names escaped", () => {
    expect(contentOf("contact", { person: "Ana López, Dr; \\", company: "A, B; C", phone: "+44 (20) 7946-0958", email: "ana@example.com", website: "example.com" }).split("\r\n")).toEqual([
      "BEGIN:VCARD", "VERSION:3.0", "N:;Ana López\\, Dr\\; \\\\;;;", "FN:Ana López\\, Dr\\; \\\\", "ORG:A\\, B\\; C", "TEL:+442079460958", "EMAIL:ana@example.com", "URL:https://example.com", "END:VCARD"]);
    expect(says("contact", { phone: "123" })).toBe("Enter the person's name.");
    expect(says("contact", { person: "Ana" })).toContain("Add a phone number");
  });
  it("can not be given a second card line through a name", () => {
    expect(contentOf("contact", { person: "Ana\r\nTEL:999", phone: "123" })).toContain("FN:Ana TEL:999\r\nTEL:123");
  });
  it("dials digits only, and says so otherwise", () => {
    expect(contentOf("phone", { phone: "020 7946.0958" })).toBe("tel:02079460958");
    expect(contentOf("phone", { phone: "*123#" })).toBe("tel:*123%23");
    expect(says("phone", { phone: "call me" })).toContain("in digits");
    expect(says("phone", { phone: "" })).toBe("Enter a phone number.");
  });
  it("escapes an email's subject and message", () => {
    expect(contentOf("email", { email: "a+b@example.com", subject: "Tea & cake?", message: "One\nTwo" })).toBe("mailto:a%2Bb@example.com?subject=Tea%20%26%20cake%3F&body=One%0D%0ATwo");
    expect(contentOf("email", { email: "a@example.com" })).toBe("mailto:a@example.com");
    for (const bad of ["ana", "ana@home", "a b@example.com", "a@example.com?bcc=x@y.zz", "a@b.com,c@d.com"]) expect(says("email", { email: bad }), bad).toContain("full email address");
  });
  it("begins a text message", () => {
    expect(contentOf("sms", { phone: "+44 7700 900123", message: "Hi: 5 pm; ok?" })).toBe("SMSTO:+447700900123:Hi: 5 pm; ok?");
    expect(contentOf("sms", { phone: "12345" })).toBe("SMSTO:12345:");
  });
  it("asks for a UPI payment", () => {
    expect(contentOf("upi", { upi: "asha@okbank", payee: "Asha & Sons", amount: "1,25,000.5", note: "Rent, Dec" })).toBe("upi://pay?pa=asha@okbank&pn=Asha%20%26%20Sons&am=125000.50&cu=INR&tn=Rent%2C%20Dec");
    expect(contentOf("upi", { upi: "asha@okbank", payee: "Asha" })).toBe("upi://pay?pa=asha@okbank&pn=Asha&cu=INR");
    expect(says("upi", { payee: "Asha" })).toContain("Enter the UPI ID");
    expect(says("upi", { upi: "asha@okbank&am=9", payee: "Asha" })).toContain("full UPI ID");
    expect(says("upi", { upi: "asha@okbank" })).toBe("Enter the name of who gets the money.");
  });
  it("never reads an amount as another one", () => {
    expect(["250", "₹ 99.5", "1,000", "007"].map(rupees)).toEqual(["250.00", "99.50", "1000.00", "7.00"]);
    for (const bad of ["2,50", "1.250", "-5", "0", "0.00", "1e3", "abc", "123456789"]) expect(() => rupees(bad), bad).toThrow(expect.objectContaining({ message: "Enter the amount in rupees, like 250 or 99.50." }));
  });
  it("says how much is too much", () => {
    expect(contentOf("text", { text: "a".repeat(MAX_BYTES) })).toHaveLength(MAX_BYTES);
    expect(says("text", { text: "a".repeat(MAX_BYTES + 9) })).toBe("That is too long for one QR code. Shorten it by about 9 characters, or put it online and use its link.");
    expect(says("text", { text: "😀".repeat(70) })).toContain("about 3 characters");
    expect(says("sms", { phone: "12345", message: "a".repeat(400) })).toMatch(/^That is too long for one QR code\. Shorten it by about \d+ characters\.$/);
  });
});

describe("words about a code", () => {
  it("offers https:// for a bare web address only", () => {
    expect(asLink("example.com/menu?x=1")).toBe("https://example.com/menu?x=1");
    expect(asLink("münchen.de/karte")).toBe("https://münchen.de/karte"); expect(asLink("हिन्दी.com")).toBe("https://हिन्दी.com");
    for (const no of ["https://example.com", "hello", "a b.com", "3.14", "ana@example.com", ""]) expect(asLink(no), no).toBeNull();
  });
  it("never shows a Wi-Fi password in a row, a name or a search", () => {
    const code = newCode("1", "", "wifi", { network: "Home", password: "hunter2hunter2" }, 1);
    expect(rowOf(code)).toEqual({ id: "1", name: "Wi-Fi Home", kind: "wifi", detail: "Wi-Fi · Home" });
    expect(search([rowOf(code)], "hunter2")).toEqual([]);
  });
  it("names a code from what is in it", () => {
    expect(nameFor("text", { text: "https://example.com/menu" })).toBe("example.com");
    expect(nameFor("upi", { payee: "Asha" })).toBe("Pay Asha");
    expect(nameFor("contact", {})).toBe("");
    expect(detailOf("upi", { upi: "asha@okbank", amount: "250" })).toBe("UPI payment · asha@okbank · ₹250");
    expect(detailOf("text", { text: "x".repeat(200) })).toHaveLength(87);
  });
  it("makes a file name every computer takes", () => {
    expect(fileName('Menu: "a/b" ..', "png")).toBe("QR code Menu a b.png");
    expect(fileName("", "svg")).toBe("QR code.svg");
  });
  it("is blank until a field of this kind has something", () => {
    for (const k of KINDS) expect(isBlank(k, { security: "wpa" }), k).toBe(true);
    expect(isBlank("wifi", { text: "x" })).toBe(true);
    expect(isBlank("wifi", { network: "x" })).toBe(false);
  });
});

describe("saved codes", () => {
  it("keeps only the fields of its kind", () => {
    expect(fieldsFor("text", { text: "a", password: "secret12", network: "n" })).toEqual({ text: "a" });
    expect(fieldsFor("wifi", { network: "n", password: "secret12", security: "none" })).toEqual({ network: "n", security: "none" });
  });
  it("leaves junk alone", () => {
    for (const v of [null, 5, "x", [], {}, { id: "a", name: "A" }, { id: "a", name: "A", kind: "text", fields: {} }, { id: "a", name: "A", kind: "fax", fields: { text: "a" } }, { id: "a", name: "A", kind: "text", fields: { text: 5 } }]) expect(readCode(v)).toBeNull();
  });
  it("finds one by name, and says which when several fit", () => {
    const all = ["Guest Wi-Fi", "Office Wi-Fi", "Menu"].map((n, i): Code => ({ v: 1, id: `c${i}`, name: n, kind: "text", fields: { text: n }, made: i }));
    expect(findByName(all, "guest").id).toBe("c0");
    expect(() => findByName(all, "wi-fi")).toThrow(expect.objectContaining({ message: "Several fit: “Guest Wi-Fi” (c0), “Office Wi-Fi” (c1). Give the id." }));
    expect(() => findByName(all, "poster")).toThrow(expect.objectContaining({ code: "not_found" }));
    expect(() => findByName(all, undefined)).toThrow(expect.objectContaining({ message: "Say which code: give its name or its id." }));
  });
});

it("knows a number, an address and a UPI ID that stand alone, and leaves dates and order numbers", () => {
  expect(["+44 20 7946 0958", "98765 43210", "ana@example.co.in", "asha@okbank"].map((t) => asKind(t)?.kind)).toEqual(["phone", "phone", "email", "upi"]);
  for (const t of ["2026-12-26", "2026-12-31 1830", "31.12.2026 18.30", "192.168.1.100", "48213", "9780141439518", "Call 98765 43210", "a@b c@d", "98765\n43210", ""]) expect(asKind(t)).toBeNull();
});
it("writes a phone number as it is dialled from anywhere, whatever the digits it was written in", () => {
  const dialled = (phone: string) => contentOf("phone", { phone });
  expect(["+44 (0)20 7946 0958", "0044 (0) 20 7946 0958", "+49 (0)30/901820", "(020) 7946 0958", "०९८७६ ५४३२१", "٠٥٠ ١٢٣ ٤٥٦٧", "０３－１２３４"].map((p) => { try { return dialled(p); } catch { return "no"; } }))
    .toEqual(["tel:+442079460958", "tel:00442079460958", "tel:+4930901820", "tel:02079460958", "tel:0987654321", "tel:0501234567", "no"]);
  expect(contentOf("contact", { person: "Ana", phone: "+44 (0)20 7946 0958" })).toContain("TEL:+442079460958");
});
