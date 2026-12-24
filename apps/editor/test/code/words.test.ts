// Code help: the plain sentences, against the words the programs really use: every message of the installed TypeScript, and what
// rustc and pyright say about small wrong programs, where they are installed.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";
import { plainWords, RULES, spoken, wordParts } from "../../src/code/words";
import { programAt } from "./program";

it("fills in the names and types of the message", () => {
  const say = (code: string, message: string) => plainWords("typescript", code, message);
  expect(say("2322", "Type 'string' is not assignable to type 'number'.")).toBe("This is `string`, but `number` is needed here.");
  expect(say("2322", "Type 'string | undefined' is not assignable to type 'string'.\n  Type 'undefined' is not assignable to type 'string'.")).toBe("This can be `undefined`, and `string` is needed here. Check for that first.");
  expect(say("2322", "Type '\"it's\"' is not assignable to type ''a' | 'b''.")).toBe("This is `\"it's\"`, but `'a' | 'b'` is needed here.");
  expect(say("2551", "Property 'toFixd' does not exist on type 'number'. Did you mean 'toFixed'?")).toBe("`number` has nothing called `toFixd`. Did you mean `toFixed`?");
  expect(say("2307", "Cannot find module './shapes' or its corresponding type declarations.")).toBe("There is no file `./shapes` to import, looking from this one.");
  expect(say("2307", "Cannot find module 'lodash' or its corresponding type declarations.")).toBe("The package `lodash` was not found. It may not be installed.");
  expect(say("2554", "Expected 1-2 arguments, but got 0.")).toBe("This call needs 1 to 2 arguments, and it has none.");
  expect(say("2554", "Expected 1 arguments, but got 2.")).toBe("This call needs 1 argument, and it has 2 arguments.");
  expect(say("2740", "Type '{}' is missing the following properties from type 'Array<string>': length, pop, push, concat, and 25 more.")).toBe("`length`, `pop`, `push`, `concat` and 25 more are missing here: `Array<string>` needs them.");
  expect(plainWords("rust", "E0308", "expected i32, found &'static str")).toBeNull();
  expect(plainWords("rust", "E0308", "mismatched types\nexpected `String`, found integer")).toBe("This is an integer, but `String` is needed here.");
  expect(plainWords("rust", "E0308", "mismatched types\nexpected enum `Option<i32>`, found `i32`")).toBe("This is `i32`, but `Option<i32>` is needed here.");
  expect(plainWords("rust", "E0599", "no method named `arae` found for struct `Square` in the current scope")).toBe("`Square` has nothing called `arae`.");
  expect(plainWords("rust", "E0063", "missing fields `a`, `b` and `c` in initializer of `S`")).toBe("`a`, `b` and `c` are missing here: `S` needs them.");
  expect(plainWords("python", "reportArgumentType", "Argument of type \"Literal[1]\" cannot be assigned to parameter \"name\" of type \"str\" in function \"run\"\n\u00a0\u00a0\"Literal[1]\" is not assignable to \"str\"")).toBe("This is `Literal[1]`, but `name` takes `str`.");
});

it("says nothing when it is not sure", () => {
  expect(plainWords("typescript", "2322", "Something new about types.")).toBeNull();
  expect(plainWords("typescript", "99999", "Type 'a' is not assignable to type 'b'.")).toBeNull();
  expect(plainWords("typescript", undefined, "Type 'a' is not assignable to type 'b'.")).toBeNull();
  expect(plainWords("go", "2322", "Type 'a' is not assignable to type 'b'.")).toBeNull();
  // A template type has backticks of its own.
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a type as TypeScript writes it
  expect(plainWords("typescript", "2322", "Type 'string' is not assignable to type '`a${string}`'.")).toBeNull();
  const long = plainWords("typescript", "2339", `Property 'x' does not exist on type '{ ${"a: string; ".repeat(30)}}'.`);
  expect(long?.length).toBeLessThan(130);
  expect(wordParts("`a` is b")).toEqual(["", "a", " is b"]);
  expect(spoken("`a` is b")).toBe("a is b");
});

it("matches the installed TypeScript word for word", () => {
  const known = new Map(Object.values((ts as unknown as { Diagnostics: Record<string, { code: number; message: string }> }).Diagnostics).map((d) => [String(d.code), d.message]));
  const off: string[] = [];
  for (const [code] of RULES.typescript ?? []) {
    const args = ["alpha", code === "7006" || code === "7031" ? "any" : "beta", "gamma", "4"];
    const message = (known.get(code) ?? "").replace(/\{(\d)\}/g, (_, i: string) => (code === "2554" || code === "2555" ? "12"[Number(i)] : args[Number(i)]) ?? "");
    const words = plainWords("typescript", code, message);
    if (!words || /undefined|``/.test(words.replace(/`undefined`|or undefined|be undefined/g, ""))) off.push(`${code}: ${message} → ${words}`);
  }
  expect(off).toEqual([]);
  expect(RULES.typescript?.length).toBeGreaterThanOrEqual(40);
});

const inFolder = (files: Record<string, string>, run: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "mini-words-"));
  try { for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text); run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

const rustc = programAt("rustc");
it.skipIf(!rustc || spawnSync(rustc, ["--version"]).status !== 0)("reads what rustc says", () => {
  const names = `use std::collections::Nope;
struct T { a: i32 } struct S { a: i32, b: String }
mod m { pub struct P { q: i32 } impl P { pub fn n() -> P { P { q: 1 } } } fn hid() {} }
enum E { A, B } trait Tr { fn must(&self); } impl Tr for T {}
fn dup() {} fn dup() {} fn one(_x: i32) {} fn lt(a: &str, _b: &str) -> &str { a }
fn main() { let _n: i32 = "x"; foo(); let _t: Missing = 1; Hash::new(); T { a: 1 }.nope(); T { a: 1 }.zz; one(1, 2); let _ = S { a: 1 };
  let _ = S { a: 1, b: String::new(), c: 1 }; m::hid(); m::P::n().q; match E::A { E::A => {} } println!("{}", T { a: 1 }); let k = 1i32; *k; T { a: 1 } == T { a: 2 }; }`;
  const borrows = `fn back() -> &'static String { let s = String::new(); &s }
fn cl() -> impl Fn() -> usize { let s = String::new(); || s.len() }
fn main() { let s = String::new(); let _m = s; println!("{}", s); let v = vec![1]; v.push(1); let c = 1; c = 2; let u: i32; println!("{}", u);
  let mut a = vec![1]; let r1 = &mut a; let r2 = &mut a; r1.push(1); r2.push(1); let mut b = vec![1]; let r = &b; b.push(1); println!("{:?}", r);
  let d = vec![1]; let r = &d; drop(d); println!("{:?}", r); let mut e = 1; let r = &e; e = 2; println!("{:?}", r);
  let out; { let inn = 1; out = &inn; } println!("{}", out); let p = (1, 2); p.0 = 3; }`;
  const lints = `use std::fmt::Display; use std::fmt::{Debug, Write}; fn never() {} struct Dead; pub fn w() { let unusedv = 2; let mut nomut = 1; println!("{}", nomut); std::fs::read("x"); }`;
  const seen = new Set<string>(), off: string[] = [];
  inFolder({ "names.rs": names, "borrows.rs": borrows, "lints.rs": lints }, (dir) => {
    for (const file of ["names.rs", "borrows.rs", "lints.rs"]) {
      const out = spawnSync(rustc ?? "", ["--edition", "2021", "--error-format=json", ...(file === "lints.rs" ? ["--crate-type", "lib"] : []), "--emit=metadata", "--out-dir", dir, file], { cwd: dir, timeout: 60_000 }).stderr.toString();
      for (const line of out.split("\n").filter((l) => l.startsWith("{"))) {
        const d = JSON.parse(line) as { message: string; code: { code: string } | null; spans: { label: string | null; is_primary: boolean }[] };
        if (!d.code || !RULES.rust?.some(([c]) => c === d.code?.code)) continue;
        // rust-analyzer puts the label of the place under the message.
        const label = d.spans.find((s) => s.is_primary)?.label, words = plainWords("rust", d.code.code, label ? `${d.message}\n${label}` : d.message);
        if (words) seen.add(d.code.code); else off.push(`${d.code.code}: ${d.message}`);
      }
    }
  });
  expect(off).toEqual([]);
  expect([...seen].sort()).toEqual(expect.arrayContaining(["E0308", "E0382", "E0425", "E0432", "E0433", "E0499", "E0502", "E0505", "E0506", "E0515", "E0560", "E0594", "E0596", "E0597", "E0599", "E0603", "E0609", "E0616", "dead_code", "unused_imports", "unused_must_use", "unused_variables"]));
});

const pyright = programAt("pyright");
it.skipIf(!pyright)("reads what pyright says", () => {
  const main = `import numpyy
from os import nope
import os, random
class A:
    x: int = 1
    def f(this) -> int:
        return "a"
def run(name: str) -> int:
    pass
a = A()
a.zzz
a.x = "s"
run()
run("a", "b")
run(1)
run("a", z=1)
helo
o = os.environ.get("A")
o.upper()
o[0]
for c in o: pass
o + "x"
if random.random() > 1:
    late = 1
print(late)
1 + "a"
a[0]
n: int = "x"
`;
  inFolder({ "a.py": main }, (dir) => {
    const out = JSON.parse(spawnSync(pyright ?? "", ["--outputjson", "a.py"], { cwd: dir, timeout: 80_000 }).stdout.toString()) as { generalDiagnostics: { rule?: string; message: string }[] };
    const rules = out.generalDiagnostics.filter((d) => d.rule);
    expect(new Set(rules.map((d) => d.rule)).size).toBeGreaterThanOrEqual(14);
    expect(rules.filter((d) => !plainWords("python", d.rule, d.message)).map((d) => `${d.rule}: ${d.message}`)).toEqual([]);
  });
}, 90_000);
