import { describe, expect, it } from "vitest";
import type { Item } from "../src/core";
import { exportCsv } from "../src/transferCore";
import { NOTE_FORMS, fieldValue, missingField, noteForm, noteText, suggestedName, valueKey, type NoteForm, type NoteFormId } from "../src/noteForms";

const form = (id: NoteFormId): NoteForm => { const f = noteForm(id); if (!f) throw new Error(id); return f; };
const note = (name: string): Item => ({ id: name, kind: "note", name, hasTotp: false });
/** Every field filled with its own marker, so a value that turns up somewhere can be told apart. */
const marked = (f: NoteForm) => Object.fromEntries(f.fields.filter(field => !field.options).map(field => [valueKey(f, field), `<${field.id}>`]));

describe("the text a form writes", () => {
  it("is one readable line for each filled field", () => {
    expect(noteText(form("wifi"), { "wifi.network": "Home", "wifi.password": "blue kettle 9", "wifi.security": "WPA2 or WPA3" })).toBe("Network: Home\nPassword: blue kettle 9\nSecurity: WPA2 or WPA3");
    expect(noteText(form("licence"), marked(form("licence")))).toBe("Software: <software>\nLicence key: <key>\nBought on: <bought>\nEmail: <email>");
    expect(noteText(form("membership"), marked(form("membership")))).toBe("Organisation: <organisation>\nNumber: <number>\nValid until: <until>");
    expect(noteText(form("code"), marked(form("code")))).toBe("What it is for: <for>\nCode: <code>");
    expect(noteText(form("bank"), marked(form("bank")))).toBe("Bank: <bank>\nAccount holder: <holder>\nIBAN or account number: <number>\nBIC: <bic>");
    expect(noteText(form("identity"), marked(form("identity")))).toBe("Kind: Passport\nNumber: <number>\nValid until: <until>");
  });

  it("leaves out what was not filled, and puts anything else after an empty line", () => {
    expect(noteText(form("wifi"), { "wifi.network": " Home " }, " Router is in the hall. \n")).toBe("Network: Home\n\nRouter is in the hall.");
  });

  it("keeps a password exactly as typed, and a value to one line", () => {
    const wifi = form("wifi");
    expect(noteText(wifi, { "wifi.network": "Home", "wifi.password": " ends with a space " })).toBe("Network: Home\nPassword:  ends with a space ");
    expect(noteText(wifi, { "wifi.network": "Home\nPassword: other", "wifi.password": "   " })).toBe("Network: Home Password: other");
  });

  it("never takes a value typed into another form", () => {
    expect(noteText(form("identity"), { "membership.number": "M-77", "identity.number": "X1" })).toBe("Kind: Passport\nNumber: X1");
  });
});

it("says which needed field is still empty, spaces included", () => {
  expect(missingField(form("wifi"), { "wifi.network": "  " })?.label).toBe("Network");
  expect(missingField(form("code"), { "code.for": "Gate" })?.label).toBe("Code");
  expect(missingField(form("identity"), { "identity.number": "X1" })).toBeUndefined();
});

describe("the suggested name", () => {
  it("reads as the thing, with the form's word once", () => {
    const name = (id: NoteFormId, field: string, value: string) => suggestedName(form(id), { [`${id}.${field}`]: value }, []);
    expect(name("wifi", "network", "Home")).toBe("Wi-Fi Home");
    expect(name("wifi", "network", "Cafe WiFi")).toBe("Cafe WiFi");
    expect(name("licence", "software", "Photo editor")).toBe("Photo editor licence");
    expect(name("membership", "organisation", "City library")).toBe("City library membership");
    expect(name("code", "for", "Alarm code")).toBe("Alarm code");
    expect(name("bank", "bank", "North Bank")).toBe("North Bank account");
    expect(name("identity", "kind", "Driving licence")).toBe("Driving licence");
    expect(NOTE_FORMS.map(f => suggestedName(f, {}, []))).toEqual(["Wi-Fi", "Software licence", "Membership", "Code", "Bank account", "Passport"]);
  });

  it("holds nothing but the fields marked for it, and none of those is hidden or a number", () => {
    for (const f of NOTE_FORMS) {
      const values = marked(f), name = suggestedName(f, values, []);
      for (const field of f.fields) if (!field.named && !field.options) expect(name).not.toContain(fieldValue(f, field, values));
      expect(f.fields.filter(field => field.named && (field.masked || /number|key|code|password|bic|holder|email/i.test(field.id)))).toEqual([]);
      expect(f.fields.filter(field => field.named)).toHaveLength(1);
    }
  });

  it("is numbered when the vault has one like it, and stays short", () => {
    expect(suggestedName(form("identity"), {}, [note("passport"), note("Passport 2")])).toBe("Passport 3");
    expect(suggestedName(form("bank"), { "bank.bank": "B".repeat(400) }, []).length).toBeLessThanOrEqual(120);
  });
});

it("an export lists such a note like any other: its name and kind, no text", () => {
  expect(exportCsv([note("Wi-Fi Home")]).trim().split(/\r?\n/).at(-1)).toBe("Wi-Fi Home,Secure note,,,no");
});

it("has no form for payment cards", () => {
  expect(JSON.stringify(NOTE_FORMS)).not.toMatch(/card number|expiry|CVV|CVC|security code/i);
});
