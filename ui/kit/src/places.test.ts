import { describe, expect, it } from "vitest";
import { MAX_PLACES, placesInText } from "./places";

/** "src/cart.ts:11:9 words" for each place, "/…" in front only when the text gave the whole path. */
const read = (text: string) => placesInText(text).places.map((p) => `${p.drive ?? ""}${p.full ? p.path : p.path.slice(1)}:${p.line}${p.column ? `:${p.column}` : ""} ${p.words}`.trim());

describe("places in a text", () => {
  it("reads what a compiler said, in the text's order, with its words", () => {
    expect(read("src/price.ts(3,1): error TS2304: Cannot find name 'foo'.\nsrc/cart.ts(11,9): error TS2322: Type 'number' is not assignable to type 'string'.\nFound 2 errors.")).toEqual([
      "src/price.ts:3:1 Cannot find name 'foo'. (TS2304)", "src/cart.ts:11:9 Type 'number' is not assignable to type 'string'. (TS2322)",
    ]);
  });

  it("reads a log from a CI service: its times, marks and tabs are not part of a line", () => {
    expect(read("build\tCheck types\t2026-01-02T10:11:12.1234567Z ##[error]src/cart.ts(11,9): error TS2322: Not a number.\n2026-01-02T10:11:12.1234567Z ::error file=src/a.ts,line=4,col=2::Missing semicolon\nError: src/b.ts(5,1): error TS1: Bad")).toEqual([
      "src/cart.ts:11:9 Not a number. (TS2322)", "src/a.ts:4:2 Missing semicolon", "src/b.ts:5:1 Bad (TS1)",
    ]);
  });

  it("keeps every frame of the person's own code and counts the ones in packages", () => {
    const text = "TypeError: Cannot read properties of undefined (reading 'price')\n    at total (/home/runner/work/shop/shop/src/cart.ts:11:9)\n    at run (/home/runner/work/shop/shop/node_modules/vitest/dist/a.js:3:4)\n    at async main (webpack:///./src/app/(shop)/page.tsx:20:3)\n    at node:internal/main/run_main_module:28:49";
    expect(read(text)).toEqual(["/home/runner/work/shop/shop/src/cart.ts:11:9 TypeError: Cannot read properties of undefined (reading 'price')", "src/app/(shop)/page.tsx:20:3 In main"]);
    expect(placesInText(text).packages).toBe(2);
  });

  it("reads Windows paths, addresses of a dev server and webpack's own", () => {
    expect(read("C:\\build\\my shop\\src\\a.ts(11,3): error TS1: No\n    at f (file:///D:/w/src/b.ts:4:5)\n  src\\c.ts:7:1\n    at g (http://localhost:5173/src/d.ts?t=17000:8:2)\nwebpack-internal:///(app-client)/./src/e.ts:9:1")).toEqual([
      "C:/build/my shop/src/a.ts:11:3 No (TS1)", "D:/w/src/b.ts:4:5 In f", "src/c.ts:7:1", "/src/d.ts:8:2 In g", "src/e.ts:9:1",
    ]);
  });

  it("reads Python, eslint, Rust, Go and Java", () => {
    expect(read('Traceback (most recent call last):\n  File "/app/main.py", line 3, in <module>\n    go()\n  File "/app/shop/cart.py", line 9, in go\n    1/0\nZeroDivisionError: division by zero')).toEqual(["/app/main.py:3 In <module>", "/app/shop/cart.py:9 ZeroDivisionError: division by zero"]);
    expect(read("/w/src/a.js\n  3:7  error  'x' is never used  no-unused-vars\n  9:1  warning  Unexpected console statement  no-console")).toEqual(["/w/src/a.js:3:7 'x' is never used (no-unused-vars)", "/w/src/a.js:9:1 Unexpected console statement (no-console)"]);
    expect(read("error[E0308]: mismatched types\n  --> src/main.rs:4:18")).toEqual(["src/main.rs:4:18 mismatched types"]);
    expect(read("goroutine 1 [running]:\nmain.pay(0x1)\n\t/w/shop/main.go:12 +0x1d")).toEqual(["/w/shop/main.go:12 In main.pay"]);
    expect(read("java.lang.NullPointerException\n\tat com.shop.cart.Cart.total(Cart.java:42)\n\tat java.base/java.lang.Thread.run(Thread.java:833)")).toEqual(["com/shop/cart/Cart.java:42 In Cart.total"]);
  });

  it("reads places in a sentence, and nothing from times, versions, addresses and code", () => {
    expect(read("Look at src/a.ts:12 and src/b.ts:4, please")).toEqual(["src/a.ts:12 Look at src/a.ts:12 and src/b.ts:4, please", "src/b.ts:4 Look at src/a.ts:12 and src/b.ts:4, please"]);
    expect(read("The total is wrong, see `src/cart.ts` line 17")).toEqual(["src/cart.ts:17 The total is wrong, see"]);
    expect(read("at 10:32:11 it took 1.2.3:4\nlistening on 127.0.0.1:8080\nconst a = { b: 1 }; // see line 3\nid: 12")).toEqual([]);
  });

  it("says a place once, tells warnings, and stops at a limit", () => {
    expect(read("a/x.ts:1:2\na/x.ts:1:2")).toEqual(["a/x.ts:1:2"]);
    expect(placesInText("src/a.ts(1,2): warning TS1: Old").places[0]?.warning).toBe(true);
    const many = placesInText(Array.from({ length: MAX_PLACES + 5 }, (_, i) => `src/a.ts:${i + 1}: x${i}y`).join("\n"));
    expect([many.places.length, many.more]).toEqual([MAX_PLACES, true]);
  });

  it("reads a very long line and a large text quickly", () => {
    const t = performance.now();
    placesInText(`${"a/".repeat(20000)}\n${"at (".repeat(5000)}\n${"x.y:".repeat(5000)}\n${"src\\a\\".repeat(900)}\n`.repeat(8));
    expect(performance.now() - t).toBeLessThan(3000);
  });
});
