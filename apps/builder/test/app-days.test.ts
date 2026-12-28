// Days in a made app's own code are the same for everybody, wherever each has it open (core/app/days.ts).
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { installHome } from "@mini/types/homeBoot";
import { daysSource, ownDate, ownDays } from "../src/core/app/days";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import { unzipStored } from "../src/core/zip";
import type { Draft } from "../src/core/types";

const ZONES = ["Asia/Kolkata", "America/New_York", "America/Los_Angeles", "America/Sao_Paulo", "Europe/London", "Pacific/Auckland", "UTC"];
const IN = { country: "IN", dates: "en-IN", numbers: "en-IN", first: 7, off: [7] };

/** What each script returns for somebody in each zone at `now`. A script is written as an app's is: its last line is `return …`. */
function said(scripts: Record<string, string>, o: { now?: string; team?: boolean; native?: boolean; zones?: string[] } = {}): Record<string, Record<string, unknown>> {
  const run = Object.entries(scripts).map(([name, script]) => {
    const [open, close] = o.native ? ["", ""] : ownDate(script);
    const boot = o.native ? "" : daysSource(script, o.team ?? true, "globalThis");
    return `{${boot}\nconst f=(${open}function(){${o.native ? script : ownDays(script)}\n}${close});let v;try{v=f()}catch(e){v=String(e)}out[${JSON.stringify(name)}]=v}`;
  });
  // The clock stands still at `now`, for the engine's Date and so for the app's.
  const clock = o.now ? `const Real=Date;const At=function(...a){return new.target?Reflect.construct(Real,a.length?a:[${JSON.stringify(o.now)}],new.target):Real()};Object.setPrototypeOf(At,Real);At.prototype=Real.prototype;At.now=()=>+new Real(${JSON.stringify(o.now)});globalThis.Date=At;` : "";
  const source = `globalThis.window=globalThis;${clock}(${installHome.toString()})(globalThis,${JSON.stringify(IN)});const out={};${run.join("\n")}\nconsole.log(JSON.stringify(out))`;
  return Object.fromEntries((o.zones ?? ZONES).map((TZ) => [TZ, JSON.parse(execFileSync(process.execPath, ["-e", source], { env: { ...process.env, TZ }, encoding: "utf8" }))]));
}
/** The same answers in every zone. */
const everywhere = (got: ReturnType<typeof said>, want: Record<string, unknown>) => { for (const [zone, v] of Object.entries(got)) expect({ zone, ...v }).toEqual({ zone, ...want }); };

const DAY = 'const d=new Date("2026-03-31");';

describe("a day alone", () => {
  it("reads as that day in every zone, by its parts and in words", () => {
    everywhere(said({
      parts: `${DAY}return [d.getFullYear(),d.getMonth(),d.getDate(),d.getDay(),d.getHours(),d.getMinutes()]`,
      words: `${DAY}return [d.toLocaleDateString(),d.toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long"}),d.toDateString(),d.toLocaleDateString("en-GB",{day:"numeric",timeZone:"UTC"})]`,
      format: `${DAY}const f=new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short"});return [f.format(d),[d].map(f.format)[0],f.formatToParts(d)[0].value,new Intl.DateTimeFormat("en-GB",{day:"numeric",timeZone:"UTC"}).format(d)]`,
      copy: `${DAY}const c=new Date(d);c.setDate(c.getDate()+1);return [c.getDate(),c.getMonth(),d.getDate(),c.toISOString().slice(0,10)]`,
      leap: 'const d=new Date("2028-02-29");d.setFullYear(d.getFullYear()+1);return [d.getMonth(),d.getDate()]',
      kept: `${DAY}return [d.toISOString(),JSON.stringify({d}),d.getUTCDate()]`,
      kind: `${DAY}return [d instanceof Date,Object.prototype.toString.call(d),d.constructor===Date,Date.name,typeof Date(),typeof Date.now(),Date.UTC(2026,0,1),isNaN(new Date("2026-13-01"))]`,
    }), {
      parts: [2026, 2, 31, 2, 0, 0],
      words: ["31/3/2026", "Tuesday 31 March", "Tue Mar 31 2026", "31"],
      format: ["31 Mar", "31 Mar", "31", "31"],
      copy: [1, 3, 31, "2026-04-01"],
      leap: [2, 1],
      kept: ["2026-03-31T00:00:00.000Z", '{"d":"2026-03-31T00:00:00.000Z"}', 31],
      kind: [true, "[object Date]", true, "Date", "string", "number", 1767225600000, true],
    });
  });

  it("counts the days to it, and is late only once it is over", () => {
    const today = "const t=new Date();t.setHours(0,0,0,0);";
    for (const now of ["2026-03-31T16:00:00Z", "2026-07-15T16:00:00Z", "2026-12-28T16:00:00Z"]) {
      const day = `const d=new Date("${now.slice(0, 10)}");`, zones = ZONES.filter((z) => z !== "Pacific/Auckland"); // there it is tomorrow already
      everywhere(said({
        late: `${today}${day}return [d<t,d.getTime()<t.getTime()]`,
        left: `${today}${day}return [Math.round((d-t)/864e5),Math.floor((d.getTime()-t.getTime())/864e5)]`,
        week: `${day}const e=new Date(d.getTime()+7*864e5);return Math.round((e-d)/864e5)`,
      }, { now, zones }), { late: [false, false], left: [0, 0], week: 7 });
    }
  });

  it("holds through the ways people put it right by themselves", () => {
    everywhere(said({
      shift: `${DAY}const l=new Date(d.getTime()+d.getTimezoneOffset()*60000);return [l.getDate(),l.toLocaleDateString()]`,
      minutes: `${DAY}d.setMinutes(d.getMinutes()+d.getTimezoneOffset());return [d.getDate(),d.getHours()]`,
      iso: `${DAY}d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,10)`,
      hours: `${DAY}d.setHours(0,0,0,0);return [d.getDate(),d.getHours(),+d===+new Date(2026,2,31)]`,
      nine: `${DAY}d.setHours(9,30);return [d.getDate(),d.getHours(),d.getMinutes()]`,
      text: 'const d=new Date("2026-03-31T00:00:00");return [d.getDate(),d.getHours()]',
      parts: 'const [y,m,x]="2026-03-31".split("-").map(Number);const d=new Date(y,m-1,x);return [d.getDate(),d.getMonth()]',
      utc: 'const d=new Date(Date.UTC(2026,2,31));d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10)',
      more: `${DAY}return new Date(new Date("2026-03-31").getTime()+864e5).toISOString().slice(0,10)`,
    }), { shift: [31, "31/3/2026"], minutes: [31, 0], iso: "2026-03-31", hours: [31, 0, true], nine: [31, 9, 30], text: [31, 0], parts: [31, 2], utc: "2026-04-01", more: "2026-04-01" });
  });
});

describe("today, cut from a time", () => {
  const ways = {
    slice: "return new Date().toISOString().slice(0, 10)", split: "return new Date().toISOString().split('T')[0]", sub: "return new Date().toISOString().substring(0,10)",
    at: "return new Date()\n  .toISOString()\n  .slice(0, 10)", minute: "return new Date().toISOString().slice(0,16)", clock: "return new Date().toISOString().slice(11,16)",
  };
  it("is the day on the person's own clock", () => {
    const got = said(ways, { now: "2026-03-31T02:40:00Z", zones: ["Asia/Kolkata", "America/New_York"] });
    expect(got["Asia/Kolkata"]).toEqual({ slice: "2026-03-31", split: "2026-03-31", sub: "2026-03-31", at: "2026-03-31", minute: "2026-03-31T08:10", clock: "08:10" });
    expect(got["America/New_York"]).toEqual({ slice: "2026-03-30", split: "2026-03-30", sub: "2026-03-30", at: "2026-03-30", minute: "2026-03-30T22:40", clock: "22:40" });
    expect(said(ways, { now: "2026-03-30T20:40:00Z", zones: ["Asia/Kolkata"] })["Asia/Kolkata"]?.slice).toBe("2026-03-31");
  });
  it("is the person's own day at their midnight too, in an app whose records may be a team's", () => {
    const s = { day: "const d=new Date();d.setHours(0,0,0,0);return d.toISOString().slice(0,10)", cell: "return new Date(2026,2,29).toISOString().slice(0,10)" };
    everywhere(said(s, { now: "2026-03-30T16:00:00Z", zones: ZONES.filter((z) => z !== "Pacific/Auckland") }), { day: "2026-03-30", cell: "2026-03-29" });
    // What one person marked in an app of their own stays under the day it was marked.
    expect(said(s, { now: "2026-03-30T16:00:00Z", zones: ["Asia/Kolkata"], team: false })).toEqual(said(s, { now: "2026-03-30T16:00:00Z", zones: ["Asia/Kolkata"], native: true }));
  });
  it("leaves alone what is a time in London on purpose", () => {
    for (const s of [
      "const n=new Date();return new Date(n-n.getTimezoneOffset()*6e4).toISOString().slice(0,10)", "return d.toISOString().slice(0,16)+'Z'", "return `${d.toISOString().slice(0,16)}:00Z`",
      "return new Date(day+'T12:00:00Z').toISOString().slice(0,10)", "return d.toISOString()", "return d.toISOString().slice(0,19)", "return d.toISOString().split('T')[1]",
    ]) expect(ownDays(s)).toBe(s);
    everywhere(said({ now: "const n=new Date(\"2026-03-31T09:00\");return new Date(n-n.getTimezoneOffset()*6e4).toISOString().slice(0,16)" }), { now: "2026-03-31T09:00" });
  });
});

it("changes nothing for a moment, and adds nothing to an app without a Date", () => {
  const s = {
    parts: 'const d=new Date("2026-03-31T10:20:30Z");return [d.getDate(),d.getHours(),d.getTime(),d.toLocaleString(),d.toString(),d.toISOString(),+d,`${d}`]',
    sets: "const d=new Date(1774000000000);d.setMonth(1,3);d.setHours(4,5,6,7);d.setDate(40);return [d.getTime(),d.setMinutes(3),d.setTime(5),+d]",
    midnight: 'const d=new Date("2026-06-01T17:00:00-07:00");return [d.getDate(),d.getHours(),d.toLocaleDateString()]',
    range: 'return new Intl.DateTimeFormat("en-GB",{hour:"numeric",minute:"numeric"}).formatRange(new Date(1774000000000),new Date(1774009000000))',
    none: "return [typeof new Intl.DateTimeFormat(\"en-GB\").format(),new Date(null).getTime(),new Date(undefined).getTime()]; Date",
  };
  expect(said(s)).toEqual(said(s, { native: true }));
  expect(daysSource("const day = updateDate; row.Date = 1", true)).toBe("");
  expect(ownDate("row.Date")).toEqual(["", ""]);
});

describe("a page and what an app does by itself", () => {
  const page = (script: string, tables = "") => `<!doctype html><html><head><title>Plan</title></head><body><main></main>${tables}<script>\n${script}\n</script></body></html>`;
  const dated = 'const today = new Date().toISOString().slice(0, 10);\nmini.table("jobs");';
  const TABLES = '<script type="application/json" data-mini-tables>{"jobs":{"one":"job","title":"what","fields":{"what":"text!","due":"date"}}}</script>';
  const draft = (html: string): Draft => ({ ...draftOf("focus"), app: { html, header: { name: "Plan", description: "A plan.", icon: "list", permissions: ["notify"] }, turns: [], head: -1, snapshots: {} } });

  it("gives the app's script the days, in the preview and once installed, and leaves its lines where they are", () => {
    for (const doc of [buildAppDoc(page(dated, TABLES), { theme: "light" }), unzipStored(installPackage(draft(page(dated, TABLES))))["ui/index.html"] ?? ""]) {
      const all = [...doc.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? ""), own = all.find((s) => s.startsWith("__mb.start(")) ?? "";
      expect(own).toMatch(/^__mb\.start\(\(Date=>function\(localStorage,sessionStorage,mini\)\{\n/);
      expect(own).toContain("\nconst today = new Date().toISOString(10).slice(0, 10);\nmini.table(\"jobs\");\n");
      expect(own).toContain("\n})(globalThis.__mbDate||globalThis.Date)");
      expect(all.filter((s) => /__mbDate\s*=[^=]/.test(s)).length).toBe(1);
    }
  });

  it("puts nothing in an app that names no date", () => {
    for (const doc of [buildAppDoc(page('mini.table("jobs");', TABLES), { theme: "light" }), unzipStored(installPackage(draft(page('mini.table("jobs");', TABLES))))["ui/index.html"] ?? ""])
      expect(doc).not.toContain("__mbDate");
  });
});
