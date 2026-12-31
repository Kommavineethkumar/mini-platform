import { encodeQr } from "@mini/kit/src/qr";
import jsQR from "jsqr";
import { describe, expect, it } from "vitest";
import { contentOf, type Fields, fieldsFor, type Kind } from "../src/core";
import { meaningOf } from "../src/meaning";
import { designOf, MARGIN, styledQr } from "../src/design";
import { codesIn, edged, SIDES, wordsIn } from "../src/reader";

const shown = (text: string) => { const m = meaningOf(text); return { title: m.title, facts: Object.fromEntries(m.facts.map((f) => [f.label, f.value])), warnings: m.warnings.join(" ") }; };

describe("what a code says", () => {
  it("gives back what was filled in, for every kind this app makes", () => {
    const all: [Kind, Fields][] = [
      ["text", { text: "https://example.com/menu?a=1+2" }], ["text", { text: "Table 4\nby the window" }],
      ["wifi", { network: "Home;1, \\\"x\"", password: "a:b;c,d\\e f", security: "wpa" }], ["wifi", { network: "Café", security: "none" }], ["wifi", { network: "Back room", password: "open;sesame", security: "wpa", hidden: true }], ["wifi", { network: "Old", password: "12345", security: "wep" }],
      ["contact", { person: "Asha Rao, PhD", phone: "+919876543210", email: "asha@example.com", company: "Rao; Sons", website: "https://example.com" }],
      ["contact", { person: "Ana Ruiz", job: "Doctor; heart, lungs", address: "Calle Mayor, 5; 28013 Madrid" }],
      ["contact", { person: "R\\nD", company: "C:\\new; \\", phone: "112" }],
      ["phone", { phone: "+442079460958" }], ["email", { email: "ana@example.com", subject: "Hi + bye & more", message: "Two\nlines" }], ["sms", { phone: "+15550100", message: "On my way: 5 min?" }],
      ["upi", { upi: "asha@okbank", payee: "Asha & Co", amount: "250", note: "Tea" }], ["upi", { upi: "asha@okbank", payee: "Asha", amount: "99.50" }],
    ];
    for (const [kind, f] of all) { const m = meaningOf(contentOf(kind, f)); expect(m.kind).toBe(kind); expect(fieldsFor(kind, m.fields), kind).toEqual(fieldsFor(kind, f)); }
  });
  it("says where a link goes, whatever it looks like", () => {
    expect(shown("https://www.example.com/menu")).toEqual({ title: "A link to example.com", facts: { Site: "www.example.com", Address: "https://www.example.com/menu" }, warnings: "" });
    expect(meaningOf("example.com/menu").link).toBe("https://example.com/menu");
    expect(shown("https://bank.example@evil.example/login")).toMatchObject({ title: "A link to evil.example", warnings: expect.stringContaining("This opens evil.example.") });
    for (const [text, says] of [["http://example.com", "not encrypted"], ["https://192.0.2.7/pay", "a number, not a name"], ["https://xn--pypal-4ve.example/", "look like others"], ["https://bit.ly/3x", "short link"], ["https://example.com/app.apk", "installs something"]] as const) expect(shown(text).warnings, text).toContain(says);
  });
  it("never makes a link of what a window could run, or of a sentence", () => {
    for (const text of ["javascript:alert(1)", "data:text/html,<b>x</b>", "file:///etc/hosts", "see https://example.com now", "https://"]) expect(meaningOf(text).link, text).toBeUndefined();
  });
  it("warns about money, a phone's settings and keys, and hides what is secret", () => {
    expect(shown("upi://pay?pa=x@okbank&pn=Lottery&am=abc")).toMatchObject({ facts: { Amount: "The payer types it" }, warnings: expect.stringContaining("pays money out") });
    expect(shown("tel:*21*5550100%23").warnings).toContain("phone's settings"); expect(shown("SMSTO:900:YES")).toMatchObject({ facts: { To: "900", Message: "YES" }, warnings: expect.stringContaining("may cost money") });
    expect(meaningOf("otpauth://totp/Shop:ana?secret=ABC").facts.at(-1)).toMatchObject({ label: "Key", secret: true });
    expect(meaningOf("WIFI:S:Home;T:WPA;P:hush hush;;").facts.at(-1)).toEqual({ label: "Password", value: "hush hush", secret: true });
  });
  it("tells the days and times of the event itself, with the zone it names", () => {
    const zoned = "BEGIN:VCALENDAR\r\nBEGIN:VTIMEZONE\r\nTZID:Europe/London\r\nBEGIN:STANDARD\r\nDTSTART:19701025T020000\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\nBEGIN:VEVENT\r\nBEGIN:VALARM\r\nDESCRIPTION:Reminder\r\nEND:VALARM\r\nSUMMARY:Fair\r\nDTSTART;TZID=Europe/London:20270501T100000\r\nDTEND;TZID=Europe/London:20270501T110000\r\nEND:VEVENT\r\nEND:VCALENDAR";
    expect(shown(zoned).facts).toEqual({ Event: "Fair", Starts: "2027-05-01 10:00 (Europe/London)", Ends: "2027-05-01 11:00 (Europe/London)" });
    // An event of whole days ends on the day before the one it names.
    expect(shown("BEGIN:VEVENT\nSUMMARY:Fair\nDTSTART;VALUE=DATE:20270227\nDTEND;VALUE=DATE:20270301\nEND:VEVENT").facts).toEqual({ Event: "Fair", Starts: "2027-02-27", Ends: "2027-02-28" });
    expect(shown("BEGIN:VEVENT\nSUMMARY:Fair\nDTSTART;VALUE=DATE:20270501\nDTEND;VALUE=DATE:20270501\nEND:VEVENT").facts).toMatchObject({ Ends: "2027-05-01" });
  });
  it("keeps the whole text of a code that says more than the form can", () => {
    const whole = (t: string) => !!meaningOf(t).whole, card = (...l: string[]) => ["BEGIN:VCARD", "VERSION:3.0", "FN:Asha Rao", ...l, "END:VCARD"].join("\r\n");
    for (const t of [card("TEL:112"), card("TEL:112", "TITLE:Chef", "ADR:;;1 Lake Road;Pune;;;", "NOTE:", "REV:2026"), "WIFI:T:WPA;S:Home;P:12345678;H:true;;", "MECARD:N:Rao,Asha;TEL:123456;ADR:Pune;;", "mailto:a@example.com?subject=Hi", "upi://pay?pa=asha@okbank&pn=Asha&am=10&cu=INR"]) expect(whole(t), t).toBe(false);
    for (const t of [card("TEL:112", "TEL:113"), card("TEL:112", "NOTE:Rings twice"), card("TEL:112", "BDAY:19900101"), "MECARD:N:Rao,Asha;TEL:123456;TEL:654321;;", "WIFI:T:WPA2-EAP;S:Work;P:12345678;E:PEAP;I:asha;;",
      "mailto:a@example.com?cc=b@example.com&subject=Hi", "mailto:a@example.com,b@example.com", "smsto:+15550100,+15550101:Hi", "upi://pay?pa=shop@okbank&pn=Shop&am=10&cu=INR&tr=T1&sign=abc", "upi://pay?pa=shop@okbank&am=10"]) expect(whole(t), t).toBe(true);
    expect(shown("mailto:a@example.com?cc=b@example.com&bcc=c@example.com").facts["Copies to"]).toBe("b@example.com, c@example.com");
  });
  it("takes the quotation marks that some makers put around a Wi-Fi name off, and leaves those of the name", () => {
    expect(meaningOf('WIFI:S:"Home";T:WPA;P:"12345678";;').fields).toMatchObject({ network: "Home", password: "12345678" });
    expect(meaningOf('WIFI:S:"My \\"café\\"";T:WPA;P:12345678;;').fields.network).toBe('My "café"'); expect(meaningOf('WIFI:S:\\"Home\\";T:nopass;;').fields.network).toBe('"Home"');
  });
  it("reads the letters of a card from an old phone", () => {
    expect(shown("BEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:;Jos=C3=\r\n=A9 Ruiz;;;\r\nFN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Jos=C3=A9 Ruiz\r\nTEL;CELL:112\r\nADR;ENCODING=QUOTED-PRINTABLE:;;1 Lake Road=0D=0APune;;;;\r\nEND:VCARD").facts).toEqual({ Name: "José Ruiz", Phone: "112", Address: "1 Lake Road Pune" });
  });
  it("reads what other makers write", () => {
    expect(shown("MECARD:N:Rao,Asha;TEL:123456;EMAIL:a@example.com;;")).toMatchObject({ title: "Contact: Asha Rao", facts: { Phone: "123456" } });
    expect(shown("BEGIN:VCARD\nVERSION:4.0\nN:Rao;Asha;;Dr;\nitem1.TEL;TYPE=cell:tel:+91 1\nTEL:+91 2\nADR:;;1 Lake Road;Pune;;411001;India\nEND:VCARD").facts).toEqual({ Name: "Dr Asha Rao", Phone: "+91 1", "Other phones": "+91 2", Address: "1 Lake Road, Pune, 411001, India" });
    expect(shown("BEGIN:VEVENT\r\nSUMMARY:Garden party\r\nDTSTART:20270501T153000Z\r\nLOCATION:Lake Road\\, 1\r\nEND:VEVENT")).toMatchObject({ title: "An event: Garden party", facts: { Starts: "2027-05-01 15:30 UTC", Place: "Lake Road, 1" } });
    expect(shown("MATMSG:TO:a@example.com;SUB:Hi;BODY:There;;")).toMatchObject({ facts: { To: "a@example.com", Subject: "Hi", Message: "There" } });
    expect(shown("geo:18.52,73.85?q=Pune").facts).toEqual({ North: "18.52", East: "73.85", Name: "Pune" });
    for (const odd of ["WIFI:", "upi://pay", "BEGIN:VCARD", "MECARD:", "mailto:", "%E0%A4%A", "tel:%"]) expect(() => meaningOf(odd)).not.toThrow();
  });
});

/** A white picture with codes on it, as pixels. */
function picture(w: number, h: number, ...codes: { text: string; x: number; y: number; scale: number; light?: [number, number, number] }[]): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4).fill(255);
  for (const c of codes) encodeQr(c.text).modules.forEach((row, j) => { row.forEach((dark, i) => {
    for (let y = 0; y < c.scale; y++) for (let x = 0; x < c.scale; x++) px.set(dark ? [30, 30, 60] : (c.light ?? [255, 255, 255]), 4 * ((c.y + j * c.scale + y) * w + c.x + i * c.scale + x));
  }); });
  return px;
}
describe("finding codes in a picture", () => {
  const find = (d: Uint8ClampedArray, w: number, h: number) => jsQR(d, w, h);
  it("finds one, several from the top left on, the same one once, and none in an empty picture", async () => {
    expect(await codesIn(picture(300, 300, { text: "Grüße, नमस्ते 😀", x: 60, y: 60, scale: 5 }), 300, 300, find)).toEqual(["Grüße, नमस्ते 😀"]);
    const two = picture(620, 560, { text: "right", x: 360, y: 44, scale: 6 }, { text: "left", x: 50, y: 40, scale: 6 }, { text: "left", x: 50, y: 330, scale: 6 }, { text: "low", x: 360, y: 330, scale: 6, light: [220, 235, 220] });
    expect(await codesIn(two, 620, 560, find)).toEqual(["left", "right", "low"]);
    expect(await codesIn(picture(200, 200), 200, 200, find)).toEqual([]);
  });
  it("reads the codes of dots that this app makes, at one of the sizes it tries", () => {
    // The picture as a window draws it at that size: how much of each pixel a dot covers.
    const dotted = (text: string, side: number) => {
      const { qr } = styledQr(text, designOf({ shape: "dots" })), dim = qr.size + 2 * MARGIN, px = new Uint8ClampedArray(side * side * 4).fill(255), fine = Math.max(2, Math.ceil((dim * 6) / side));
      const corner = (x: number, y: number) => (x < 7 && (y < 7 || y >= qr.size - 7)) || (x >= qr.size - 7 && y < 7);
      const ink = (u: number, v: number) => { const x = Math.floor(u) - MARGIN, y = Math.floor(v) - MARGIN; return qr.modules[y]?.[x] === true && (corner(x, y) || Math.hypot((u % 1) - 0.5, (v % 1) - 0.5) < 0.45); };
      for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
        let n = 0;
        for (let i = 0; i < fine * fine; i++) if (ink(((x + ((i % fine) + 0.5) / fine) * dim) / side, ((y + (Math.floor(i / fine) + 0.5) / fine) * dim) / side)) n++;
        px.fill(255 * (1 - n / (fine * fine)), 4 * (y * side + x), 4 * (y * side + x) + 3);
      }
      return px;
    };
    for (const text of ["https://example.com", "WIFI:T:WPA;S:Home;P:correct horse battery;;", "Grüße, नमस्ते 😀", "y".repeat(110)]) expect(SIDES.some((side) => find(dotted(text, side), side, side)?.data === text), text).toBe(true);
  }, 60_000);
  it("reads a dark code on strong pink paper, and one that was cut out to its very edge", () => {
    // White beside strong paper makes the paper look dark, so the frame that is put around a picture takes the picture's own light colour.
    const paint = (quiet: number, paper: [number, number, number]) => {
      const { modules, size } = encodeQr("https://example.com/m"), scale = 8, edge = 20, w = (size + 2 * quiet) * scale + 2 * edge, d = new Uint8ClampedArray(w * w * 4).fill(255);
      for (let y = edge; y < w - edge; y++) for (let x = edge; x < w - edge; x++) d.set(modules[Math.floor((y - edge) / scale) - quiet]?.[Math.floor((x - edge) / scale) - quiet] ? [31, 4, 26] : paper, 4 * (y * w + x));
      return { d, w, edge };
    };
    for (const [quiet, paper] of [[4, [234, 47, 97]], [0, [234, 47, 97]], [0, [255, 255, 255]]] as const) {
      const { d, w, edge } = paint(quiet, [...paper]);
      edged(d, w, w, edge);
      expect([...d.slice(0, 3)]).toEqual([...paper]);
      expect(find(d, w, w)?.data, `${quiet} ${paper}`).toBe("https://example.com/m");
    }
  });
  it("reads the letters of an old maker", () => { expect(wordsIn({ data: "", binaryData: [0x43, 0x61, 0x66, 0xe9] })).toBe("Café"); });
});
