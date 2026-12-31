import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { agreeing, detailsOf, type Detail } from "../src/core";
import { readTable, writeTable } from "../src/csv";
import { readVcards, writeVcards } from "../src/vcard";
import worker, { type Actions, type Undo, type Whole } from "../src/worker";

const TODAY = "2026-12-24", card = (...l: string[]) => ["BEGIN:VCARD", "VERSION:3.0", "FN:Ann", ...l, "END:VCARD"].join("\r\n");
const PHONES: Detail[] = [{ value: "+49 170 1", label: "mobile" }, { value: "030 555", label: "work" }, { value: "030 556", label: "work fax" }, { value: "77", label: "Holiday home, lake" }, { value: "office: 88" }];
const EMAILS: Detail[] = [{ value: "ann@home.test" }, { value: "ann@work.test", label: "work" }, { value: "a@b.test", label: "Fax; old" }];
const whole = (p: Partial<Whole>): Whole => ({ name: "Ann", notes: [], gifts: [], promises: [], talks: [], ...p });
const ANN = whole({ phone: "+49 170 1", phones: PHONES, email: "ann@home.test", emails: EMAILS, dates: [{ title: "Exam", date: "2027-01-05", yearly: false }] });

describe("several numbers in files", () => {
  it("come from a contact file with the words for each, the preferred one first", () => {
    const [p] = readVcards(card("TEL;TYPE=HOME,VOICE:1", "item1.TEL:2", "item1.X-ABLabel:_$!<School>!$_", "item2.TEL;type=pref:3", "item2.X-ABLabel:Lake house", "TEL;WORK;FAX:4", "TEL;TYPE=CELL:1", "EMAIL;TYPE=INTERNET,WORK:w@a.test", "EMAIL;TYPE=HOME:h@a.test"), TODAY).people;
    expect(p).toEqual({ name: "Ann", phone: "3", phones: [{ value: "3", label: "Lake house" }, { value: "1", label: "home" }, { value: "2", label: "School" }, { value: "4", label: "work fax" }], email: "w@a.test", emails: [{ value: "w@a.test", label: "work" }, { value: "h@a.test", label: "home" }] });
  });
  it("go back to a phone whole, and come back the same", () => {
    const text = writeVcards([ANN]), open = text.replace(/\r\n /g, "");
    for (const l of ["TEL;TYPE=CELL;TYPE=PREF:+49 170 1", "TEL;TYPE=WORK:030 555", "TEL;TYPE=WORK;TYPE=FAX:030 556", "item2.X-ABLABEL:Holiday home\\, lake", "item1.X-ABLABEL:Exam", "EMAIL;TYPE=INTERNET;TYPE=PREF:ann@home.test"]) expect(open).toContain(l);
    const { notes: _n, gifts: _g, promises: _p, talks: _t, ...rest } = ANN;
    expect(readVcards(text, TODAY).people).toEqual([rest]);
    for (const phones of [[{ value: "1", label: "mobile" }], [{ value: "1", label: "work" }], [{ value: "1", label: "Work Mobile" }], [{ value: "1" }, { value: "2" }]]) expect(readVcards(writeVcards([whole({ phone: "1", phones })]), TODAY).people).toEqual([{ name: "Ann", phone: "1", phones }]);
    expect(writeVcards([whole({ phone: "1", email: "e@a.test" })])).toContain("TEL;TYPE=CELL:1\r\nEMAIL;TYPE=INTERNET:e@a.test\r\n");
  });
  it("fill a table with columns of their own, only where somebody has them", () => {
    expect(writeTable([whole({ phone: "1", email: "e@a.test" })])).not.toContain("Other phones");
    const { notes: _n, gifts: _g, promises: _p, talks: _t, ...rest } = ANN;
    expect(readTable(writeTable([ANN, whole({ name: "Bo", phone: "1" })]), TODAY).people).toEqual([rest, { name: "Bo", phone: "1" }]);
  });
  it("come from tables that Google and Outlook write", () => {
    const google = "Name,E-mail 1 - Label,E-mail 1 - Value,E-mail 2 - Value,Phone 1 - Label,Phone 1 - Value,Phone 2 - Type,Phone 2 - Value\nAnn,* Work,w@a.test,o@a.test,Mobile,1 ::: 2,Other,3";
    expect(readTable(google, TODAY).people).toEqual([{ name: "Ann", phone: "1", phones: [{ value: "1", label: "mobile" }, { value: "2", label: "mobile" }, { value: "3" }], email: "w@a.test", emails: [{ value: "w@a.test", label: "work" }, { value: "o@a.test" }] }]);
    expect(readTable("First Name,Mobile Phone,Business Phone,Home Phone,E-mail Address,E-mail 2 Address\nAnn,1,2,3,a@a.test,b@a.test", TODAY).people).toEqual([{ name: "Ann", phone: "1", phones: [{ value: "1", label: "mobile" }, { value: "3", label: "home" }, { value: "2", label: "work" }], email: "a@a.test", emails: [{ value: "a@a.test" }, { value: "b@a.test" }] }]);
  });
});

describe("several numbers of a person", () => {
  let host: TestHost, restore: () => void;
  beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10).getTime() }); restore = host.clock.install(); });
  afterEach(() => restore());
  const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => host.run<Actions[K]["output"]>(worker, action, input);
  const back = (u?: Undo | null) => host.run<{ undo: Undo }>(worker, u?.action ?? "", u?.input);
  const contact = async (id: string) => (await run("keepintouch.person.get.v1", { id, contact: true })).person.contact;

  it("are kept with their labels, and one change at a time is taken back", async () => {
    const { person: { id } } = await run("keepintouch.person.add.v1", { name: "Ann", phones: [{ value: " 1 ", label: " Work " }, "2", { value: "" }, { value: "2", label: "home" }], email: "e@a.test" });
    expect(await contact(id)).toEqual({ phone: "1", phones: [{ value: "1", label: "work" }, { value: "2" }], email: "e@a.test" });
    const first = await run("keepintouch.person.update.v1", { id, phone: "9" });
    expect(await contact(id)).toMatchObject({ phone: "9", phones: [{ value: "9", label: "work" }, { value: "2" }] });
    const mail = await run("keepintouch.person.update.v1", { id, emails: [{ value: "e@a.test" }, { value: "f@a.test" }] });
    await back(first.undo);
    expect(await contact(id)).toEqual({ phone: "1", phones: [{ value: "1", label: "work" }, { value: "2" }], email: "e@a.test", emails: [{ value: "e@a.test" }, { value: "f@a.test" }] });
    await back(mail.undo);
    await run("keepintouch.person.update.v1", { id, phone: "" });
    expect(await contact(id)).toEqual({ phone: "2", email: "e@a.test" });
    await run("keepintouch.person.update.v1", { id, phones: [] });
    expect(await contact(id)).toEqual({ email: "e@a.test" });
  });
  it("keep the others when one of them is made the first", async () => {
    const { person: { id } } = await run("keepintouch.person.add.v1", { name: "Ann", phones: [{ value: "1", label: "home" }, { value: "2", label: "work" }, { value: "3", label: "mobile" }] });
    await run("keepintouch.person.update.v1", { id, phone: "3" });
    expect(await contact(id)).toEqual({ phone: "3", phones: [{ value: "3", label: "mobile" }, { value: "2", label: "work" }] });
  });
  it("say what is wrong by name, and are never in a list or the parts that lists read", async () => {
    await expect(run("keepintouch.person.add.v1", { name: "Ann", phones: "1" })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("phones") });
    await expect(run("keepintouch.person.add.v1", { name: "Ann", emails: Array.from({ length: 13 }, (_, i) => `${i}@a.test`) })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("12 emails") });
    await expect(run("keepintouch.person.add.v1", { name: "Ann", phones: [{ value: "1", label: "x".repeat(31) }] })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("label in phones") });
    const { person: { id } } = await run("keepintouch.person.add.v1", { name: "Ann", phones: PHONES, emails: EMAILS });
    const seen = JSON.stringify([await run("keepintouch.home.v1", {}), await run("keepintouch.person.get.v1", { id }), await run("keepintouch.people.search.v1", { query: "ann" }), ...[...host.kv].filter(([k]) => k.startsWith("cards:"))]);
    for (const d of [...PHONES, ...EMAILS]) expect(seen).not.toContain(d.value);
    expect((await run("keepintouch.people.search.v1", { query: "ann", emails: ["Ann@work.test"] })).people[0]?.is).toBe("ann@work.test");
  });
  it("read what was kept with one number as it was, and stay right when only that one is known to who changes it", async () => {
    const { person: { id } } = await run("keepintouch.person.add.v1", { name: "Ann" }), page = `page:${id}`;
    host.kv.set(page, { v: 1, phone: "1", email: "e@a.test", notes: [], gifts: [], promises: [], talks: [], changes: [{ id: "c1", steps: [{ field: "phone", was: "0", now: "1" }] }] });
    expect(await contact(id)).toEqual({ phone: "1", email: "e@a.test" });
    await run("keepintouch.person.update.v1", { id, phones: [{ value: "1", label: "work" }, { value: "2" }] });
    // A change that was kept before there could be several.
    await run("keepintouch.undo.v1", { id, change: "c1" });
    expect(await contact(id)).toMatchObject({ phone: "0", phones: [{ value: "0", label: "work" }, { value: "2" }] });
    // An earlier version of the app writes the first one, and leaves the list as it is.
    host.kv.set(page, { ...(host.kv.get(page) as object), phone: "5" });
    expect(await contact(id)).toMatchObject({ phone: "5", phones: [{ value: "5", label: "work" }, { value: "2" }] });
    const { phone: _gone, ...left } = host.kv.get(page) as { phone: string };
    host.kv.set(page, left);
    expect(await contact(id)).toMatchObject({ phone: "2" });
  });
  it("agree whoever wrote them", () => {
    expect(agreeing({ phone: "2", phones: [{ value: "1" }, { value: "2", label: "work" }] })).toEqual({ phone: "2", phones: [{ value: "2", label: "work" }] });
    expect(agreeing({ phones: [{ value: "1" }] })).toEqual({}); expect(detailsOf({ phone: "1" }, "phone")).toEqual([{ value: "1" }]);
  });
  it("are all there to be copied for the person in the command bar", async () => {
    await run("keepintouch.person.add.v1", { name: "Ann", phones: [{ value: "1", label: "work" }, { value: "2" }] });
    const r = await run("keepintouch.launcher.find.v1", { query: "ann" }) as { items: { actions: { title: string }[] }[] };
    expect(r.items[0]?.actions.map((a) => a.title)).toEqual(["Open in Keep in touch", "Copy phone number (work)", "Copy phone number 2", "Talked today"]);
  });
});
