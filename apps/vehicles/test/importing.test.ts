// Files as other car apps write them, made up here from memory of each one's export, read by the real worker.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

let host: TestHost, restore: () => void;
const start = (): void => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); };
beforeEach(() => start());
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(misfit(JSON.parse(JSON.stringify(out)), (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
  return out;
}
const refusal = (action: keyof Actions & string, input: unknown): Promise<string> => host.run(worker, action, input as never).then(() => "it went through", (e: Error) => e.message);
const car = async (name = "Swift", more: Record<string, unknown> = {}): Promise<string> => (await run("vehicles.vehicle.v1", { name, currency: "INR", ...more })).id;
const book = async (vehicle?: string): Promise<{ fills: string[]; works: string[]; papers: string[] }> => { const b = await run("vehicles.get.v1", vehicle ? { vehicle } : {}); return { fills: b.fills.map((f) => `${f.day} ${f.text}${f.missed ? ", missed" : ""}`), works: b.works.map((w) => `${w.day} ${w.what} ${w.odometer ?? "-"} ${w.cost ?? "-"} ${w.note ?? ""}`.trim()), papers: b.papers.map((p) => `${p.what} ${p.until ?? "-"} ${p.atOdometer ?? "-"}`) }; };

const FUELIO = `"## Vehicle"
"Name","Description","DistUnit","FuelUnit","ConsumptionUnit","ImportCSVDateFormat"
"Old Swift","","0","0","0","yyyy-MM-dd"
"## Log"
"Data","Odo (km)","Fuel (litres)","Full","Price (optional)","l/100km (optional)","latitude (optional)","longitude (optional)","City (optional)","Notes (optional)","Missed","TankNumber","FuelType","VolumePrice"
"2026-12-10 08:15","10900","30.5","1","3111.0","5.1","0.0","0.0","","","0","1","100","102.0"
"2026-11-20 08:15","10300","30","1","3000","","0.0","0.0","","","0","1","100","100"
"2026-11-10 08:15","99300","30","1","3000","","0.0","0.0","","","0","1","100","100"
"2026-11-01 08:15","10000","20","0","2000","","0.0","0.0","","","1","1","100","100"
"## CostCategories"
"CostTypeID","Name","priority","color"
"1","Service","0","#fff"
"## Costs"
"CostTitle","Date","Odo","CostTypeID","Notes","Cost","flag","idR","read","RemindOdo","RemindDate","isTemplate","RepeatOdo","RepeatMonths","isIncome","UniqueId"
"New tyres","2026-11-15","10200","1","two of them","8000.0","0","0","1","0","2011-01-01","0","0","0","0","3"
"","2026-11-16","0","1","","0","0","0","1","0","2011-01-01","0","0","0","0","4"
"Sold a wheel","2026-11-17","0","1","","500","0","0","1","0","2011-01-01","0","0","0","1","5"
`;

describe("files of other apps", () => {
  it("Fuelio: fill-ups, costs by their name or kind, and a new vehicle as the file calls it", async () => {
    const p = await run("vehicles.import.preview.v1", { text: FUELIO });
    expect(p).toMatchObject({ adds: 5, from: "Fuelio", newName: "Old Swift", message: "3 fill-ups and 2 entries of work to add to a new vehicle, Old Swift.", leftOut: 2 });
    expect(p.leftReasons.sort()).toEqual(["1 row has an odometer that does not fit the days around it.", "1 row is money coming in."]);
    const r = await run("vehicles.import.v1", { text: FUELIO, name: "fuelio.csv" });
    expect(r.message).toBe("Added 3 fill-ups and 2 entries of work to Old Swift.");
    const b = await book();
    expect(b.fills.map((f) => f.replace(/[^\d ,.a-zA-Z-]/g, ""))).toEqual(["2026-12-10 30.5 L, 3,111, at 10,900 km", "2026-11-20 30 L, 3,000, at 10,300 km", "2026-11-01 20 L, 2,000, at 10,000 km, not a full tank, missed"]);
    expect(b.works).toEqual(["2026-11-16 Service - -", "2026-11-15 New tyres 10200 8000 two of them"]);
    expect(await run("vehicles.import.preview.v1", { text: FUELIO, vehicle: r.vehicle })).toMatchObject({ adds: 0, message: "Nothing to add." });
    expect((await run("vehicles.import.undo.v1", { id: r.id })).message).toBe("Took back 5 entries from fuelio.csv.");
    expect((await run("vehicles.list.v1", {})).vehicles).toEqual([]);
  });
  it("Fuelly: the price is for one gallon, and miles need a vehicle that counts in them", async () => {
    const text = "car_name,model,mpg,odometer,miles,gallons,price,city_percentage,fuelup_date,date_added,tags,notes,missed_fuelup,partial_fuelup\nCivic,,30,5000,300,10,3.5,50,2026-12-01,2026-12-01,,,0,0\nCivic,,30,5150,150,5.5,3.509,50,2026-12-08,2026-12-08,,,0,1\n";
    await car();
    const [swift] = (await run("vehicles.list.v1", {})).vehicles;
    expect(await refusal("vehicles.import.preview.v1", { text, vehicle: swift?.id })).toBe("This file counts in miles, and Swift does not. Add it as a new vehicle.");
    const r = await run("vehicles.import.v1", { text });
    const b = await run("vehicles.get.v1", { vehicle: r.vehicle });
    expect(b.vehicle).toMatchObject({ name: "Civic", distance: "mi", fuel: "gal" });
    expect(b.fills.map((f) => [f.day, f.odometer, f.amount, f.cost, f.full])).toEqual([["2026-12-08", 5150, 5.5, 19.3, false], ["2026-12-01", 5000, 10, 35, true]]);
  });
  it("Drivvo, and a plain table with dates that fit both ways", async () => {
    const id = await car();
    const text = '##Refuelling\n"Odometer (km)","Date","Fuel","Price / L","Total cost","Volume","Full tank","Notes"\n"12,000","2026-12-01 10:00","Petrol","100","1,000","10","Yes",""\n##Service\n"Odometer (km)","Date","Total cost","Type of service","Notes"\n"12,010","2026-12-02 10:00","1,500","Oil change",""\n##Income\n"Odometer (km)","Date","Value","Type of income","Notes"\n"12,010","2026-12-02","1,500","Ride",""\n';
    expect(await run("vehicles.import.v1", { text, vehicle: id })).toMatchObject({ added: 2, message: "Added 1 fill-up and 1 entry of work to Swift." });
    expect((await book()).works).toEqual(["2026-12-02 Oil change 12010 1500"]);
    const plain = "Date,Odometer,Litres,Cost\n03/12/2026,12100,5,500\n04/12/2026,12200,5,500\n";
    expect(await run("vehicles.import.preview.v1", { text: plain, vehicle: id })).toMatchObject({ adds: 2, dayFirst: true, dayExample: { text: "03/12/2026", date: "2026-12-03" } });
    expect(await run("vehicles.import.preview.v1", { text: plain, vehicle: id, dayFirst: false })).toMatchObject({ adds: 0, dayFirst: false });
  });
});

describe("numbers of other countries", () => {
  const fills = async (text: string, more: Record<string, unknown> = {}) => { const id = await car("Golf", { currency: "EUR", ...more }); await run("vehicles.import.v1", { text, vehicle: id }); return (await run("vehicles.get.v1", { vehicle: id })).fills.map((f) => [f.odometer, f.amount, f.cost]); };
  it("reads points for thousands and a comma for decimals, all through the file", async () => {
    expect(await fills("Date;Odometer;Litres;Total cost\n01.12.2026;12.345;35,125;1.234,50\n02.12.2026;12.845;40,5;62,10 €\n05.12.2026;13.456,5;41;1.062\n")).toEqual([[13456.5, 41, 1062], [12845, 40.5, 62.1], [12345, 35.125, 1234.5]]);
  });
  it("knows an odometer in thousands where nothing else in the file tells", async () => {
    expect(await fills("Date;Odometer;Litres;Total cost\n01.12.2026;12.345;35;60\n02.12.2026;12.845;41;62\n")).toEqual([[12845, 41, 62], [12345, 35, 60]]);
  });
  it("still reads a point before the decimals where the file writes one", async () => {
    expect(await fills('Date,Odometer,Litres,Total cost\n2026-12-01,950.000,35.125,45.123\n2026-12-02,1200.500,40.5,"1,062"\n')).toEqual([[1200.5, 40.5, 1062], [950, 35.125, 45.12]]);
  });
  it("reads a cost with its currency beside it, and says when one was not understood", async () => {
    const text = 'Date,Odometer,Litres,Cost\n2026-12-01,1000,30,"Rs. 3,000"\n2026-12-02,1100,30,Rs.3100.50\n2026-12-03,1200,30,free\n2026-12-04,1300,30,-\n', id = await car();
    expect((await run("vehicles.import.preview.v1", { text, vehicle: id })).notes).toEqual(["1 row has a cost that was not understood. It comes without it."]);
    await run("vehicles.import.v1", { text, vehicle: id });
    expect((await run("vehicles.get.v1", {})).fills.map((f) => f.cost)).toEqual([undefined, undefined, 3100.5, 3000]);
  });
});

describe("what is here already", () => {
  it("brings back what cost nothing, an odometer at 0, three decimals and the order of a day", async () => {
    await car("Leaf", { currency: "KWD" });
    await run("vehicles.work.v1", { what: "Recall", odometer: 0, cost: 0 });
    await run("vehicles.fill.v1", { odometer: 100, amount: 30, cost: 1.255 });
    await run("vehicles.fill.v1", { odometer: 300, amount: 10, cost: 2.125, full: false });
    await run("vehicles.fill.v1", { odometer: 300, amount: 10 });
    const plain = async () => { const b = await run("vehicles.get.v1", {}); return [b.economy, b.fills.map(({ id: _, ...f }) => f), b.works.map(({ id: _, ...w }) => w)]; };
    const was = await plain(), { csv } = await run("vehicles.export.v1", {}), [v] = (await run("vehicles.list.v1", {})).vehicles;
    expect(was[0]).toBe(10);
    expect((await run("vehicles.import.preview.v1", { text: csv, vehicle: v?.id ?? "" })).adds).toBe(0);
    restore();
    start();
    await run("vehicles.import.v1", { text: csv });
    expect(await plain()).toEqual(was);
  });
  it("brings back a cost from before the currency was changed", async () => {
    const id = await car("Civic", { currency: "USD" });
    await run("vehicles.fill.v1", { odometer: 100, amount: 30, cost: 12.55 });
    await run("vehicles.vehicle.v1", { id, currency: "JPY" });
    const { csv } = await run("vehicles.export.v1", {});
    expect((await run("vehicles.import.preview.v1", { text: csv, vehicle: id })).adds).toBe(0);
    restore();
    start();
    await run("vehicles.import.v1", { text: csv });
    expect((await run("vehicles.get.v1", {})).fills[0]?.cost).toBe(12.55);
  });
  it("brings back everything this app saved, as it was", async () => {
    await car("My, car");
    await run("vehicles.fill.v1", { odometer: 100.5, amount: 12.25, cost: 1200.5, day: "2026-12-01", full: false, missed: true });
    await run("vehicles.fill.v1", { odometer: 400, amount: 20, day: "2026-12-05" });
    await run("vehicles.work.v1", { what: "=Service", day: "2026-12-03", odometer: 200, cost: 900, note: "two\nlines" });
    await run("vehicles.work.v1", { what: "Wash", day: "2026-12-04" });
    await run("vehicles.paper.v1", { what: "Insurance", until: "2027-03-01" });
    await run("vehicles.paper.v1", { what: "Next service", atOdometer: 5000 });
    const was = await book(), f = await run("vehicles.export.v1", {}), [v] = (await run("vehicles.list.v1", {})).vehicles;
    expect([f.name, f.rows]).toEqual(["My car.csv", 6]);
    expect((await run("vehicles.import.preview.v1", { text: f.csv, vehicle: v?.id })).adds).toBe(0);
    restore();
    start();
    const r = await run("vehicles.import.v1", { text: f.csv, name: f.name });
    expect(await book()).toEqual(was);
    expect((await run("vehicles.get.v1", {})).vehicle).toMatchObject({ name: "My, car", currency: "INR" });
    await run("vehicles.work.v1", { id: (await run("vehicles.get.v1", {})).works[0]?.id, cost: 5 });
    expect((await run("vehicles.import.last.v1", {})).last).toMatchObject({ id: r.id, name: "My car.csv", count: 6 });
    expect((await run("vehicles.import.undo.v1", { id: r.id })).message).toBe("Took back 5 entries from My car.csv. 1 you changed or deleted since stays as it is.");
    expect((await book()).works).toEqual(["2026-12-04 Wash - 5"]);
    expect(await refusal("vehicles.import.undo.v1", { id: r.id })).toBe("That import can no longer be taken back.");
  });
  it("adds nothing twice when the same file comes again, also where it was not taken as it stands", async () => {
    const id = await car();
    // The odometer of the tyres does not fit, so they came without it; a spreadsheet hands over 35.12 with what counting in fractions left behind.
    const text = "Date,Odometer,Litres,Full\n2026-11-01,1000,35.120000000000005,yes\n2026-12-01,1500,30,yes\n", works = "Date,Odometer,Cost,Service\n2026-11-15,99300,8000,Tyres\n";
    const both = `##Refuelling\n${text}##Service\n${works}`;
    expect(await run("vehicles.import.v1", { text: both, vehicle: id })).toMatchObject({ added: 3 });
    expect((await book()).works).toEqual(["2026-11-15 Tyres - 8000"]);
    expect(await run("vehicles.import.preview.v1", { text: both, vehicle: id })).toMatchObject({ adds: 0, message: "Nothing to add." });
  });
  it("reads a table that calls the odometer Km and what was paid Amount", async () => {
    const id = await car(), read = async (text: string) => { const r = await run("vehicles.import.v1", { text, vehicle: id }); const f = (await run("vehicles.get.v1", { vehicle: id })).fills.map((x) => [x.odometer, x.amount, x.cost]); await run("vehicles.import.undo.v1", { id: r.id }); return f; };
    const rows = "2026-12-01,12000,32.5,3250\n2026-12-15,12600,30,3000\n", want = [[12600, 30, 3000], [12000, 32.5, 3250]];
    for (const head of ["Date,Km,Litres,Amount", "Date,Odometer km,Qty,Amount paid", "Date,KM reading,Petrol,Amount"]) expect(await read(`${head}\n${rows}`), head).toEqual(want);
    // With no other column for it, the amount is how much went in.
    expect((await read("Date,Odometer,Amount\n2026-12-01,12000,32.5\n"))).toEqual([[12000, 32.5, undefined]]);
  });
  it("fits new readings between the ones that are here, and brings years at once", async () => {
    const id = await car();
    await run("vehicles.fill.v1", { odometer: 5000, amount: 10, day: "2026-06-01" });
    const text = "Date,Odometer,Litres\n2026-05-01,4000,10\n2026-05-02,6000,10\n2026-07-01,4500,10\n2026-07-02,5500,10\n";
    expect(await run("vehicles.import.preview.v1", { text, vehicle: id })).toMatchObject({ adds: 2, leftOut: 2 });
    const many = Array.from({ length: 1500 }, (_, i) => `${new Date(Date.UTC(2000, 0, 1 + i * 5)).toISOString().slice(0, 10)},${i * 3},10,500`).join("\n");
    const r = await run("vehicles.import.v1", { text: `Date,Odometer,Litres,Cost\n${many}`, vehicle: "new" });
    expect(r.added).toBe(1500);
    expect((await run("vehicles.import.undo.v1", { id: r.id })).removed).toBe(1500);
  });
});

it("says what is wrong, and adds nothing", async () => {
  for (const [text, why] of [["a,b\n1,2", "No fill-ups were found"], ["", "This file is empty."], ["Date,Odometer,Litres\n", "nothing under them"], ["x\u0000", "can’t be read"], [`Date,Odometer,Litres\n${"2026-01-01,1,1\n".repeat(10_001)}`, "Up to 10000 can be imported"]] as const) expect(await refusal("vehicles.import.v1", { text })).toContain(why);
  expect(await refusal("vehicles.import.v1", { text: FUELIO, vehicle: "car:nope" })).toBe("That vehicle is not here any more.");
  const odd = await run("vehicles.import.v1", { text: "Date,Odometer,Litres,Cost\n2026-12-01,1e99,5,5\n2026-12-01,99999999999,5,5\n2026-12-01,10,0,5\n2026-12-01,10,5,99999999999\n2027-01-01,10,5,5\n<b>x</b>,10,5,5\n" });
  expect(odd).toMatchObject({ added: 1, leftOut: 5 });
});
