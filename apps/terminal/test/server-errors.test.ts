// The errors of a command that keeps running, from what servers and watchers really print (serverOutput.ts): which line of the
// project, in what words, how often, and what makes them go.
import { describe, expect, it } from "vitest";
import { flat } from "../src/problems";
import { ServerErrors } from "../src/serverErrors";
import * as o from "./serverOutput";

const watch = (command = "npm run dev", startedAt: number | null = 1000) => {
  const s = new ServerErrors({ command, cwd: "/w", startedAt });
  let now = 2000;
  return {
    print: (...lines: readonly (readonly string[])[]) => { for (const l of lines) { now += 10; s.feed(l, now); } },
    get said() { return s.said(true); },
    get list() { const said = s.said(true); return said ? flat(said.found).map((x) => `${x.file.path}:${x.problem.line}${x.problem.col ? `:${x.problem.col}` : ""} ${x.problem.message}`) : []; },
    dismiss: () => s.dismiss(),
  };
};

const CASES: [name: string, bad: readonly string[], says: string[], good: readonly string[]][] = [
  ["vite", o.VITE_BAD, ['/w/src/cart.ts:1:24 Expected ";" but found "1"'], o.VITE_UPDATE],
  ["vite with Babel, which says it twice", o.VITE_BABEL, ["/w/src/App.tsx:11:10 Unexpected token"], o.VITE_UPDATE],
  ["vite, a file that is not there", o.VITE_IMPORT, ['/w/src/cart.ts:1:15 Failed to resolve import "./nope" from "src/cart.ts". Does the file exist?'], o.VITE_UPDATE],
  ["vite, rendering on the server", o.VITE_SSR, ["/w/src/entry-server.tsx:5:10 user is not defined"], o.VITE_UPDATE],
  ["next, a mistake in the text", o.NEXT_SYNTAX, ["/w/app/(shop)/page.tsx:4:1 Unexpected token 'main'. Expected jsx identifier"], [" ✓ Compiled in 120ms (500 modules)"]],
  ["next, a file that is not there", o.NEXT_MISSING, ["/w/app/page.tsx:3:2 Module not found: Can't resolve './nope'"], [" ✓ Compiled /about in 1200ms"]],
  ["next, older words", o.NEXT_FAILED, ["/w/pages/index.js:3:1 Module not found: Can't resolve './nope'"], ["event - compiled client and server successfully in 120 ms (180 modules)"]],
  ["next, while it draws a page", o.NEXT_RUN, ["/w/app/page.tsx:12:15 TypeError: Cannot read properties of undefined (reading 'name')"], [" ✓ Compiled in 120ms"]],
  ["next 14, whose stack names other lines", o.NEXT_RUN_14, ["/w/app/page.tsx:12:15 TypeError: Cannot read properties of undefined (reading 'name')"], [" ✓ Compiled in 120ms"]],
  ["webpack", o.WEBPACK_MISSING, ["/w/src/index.js:5:1 Module not found: Can't resolve './nope' in '/w/src'"], o.WEBPACK_OK],
  ["webpack with Babel", o.WEBPACK_BABEL, ["/w/src/index.js:5:11 Unexpected token"], o.WEBPACK_OK],
  ["webpack with a type check", o.WEBPACK_TS, ["/w/src/index.ts:5:8 TS2322: Type 'string' is not assignable to type 'number'."], o.WEBPACK_OK],
  ["webpack with ts-loader", o.WEBPACK_LOADER, ["/w/src/index.ts:5:7 TS2322: Type 'string' is not assignable to type 'number'."], o.WEBPACK_OK],
  ["esbuild", o.ESBUILD_BAD, ['/w/src/cart.ts:1:23 Expected ";" but found "1"'], o.ESBUILD_OK],
  ["node, an error that was caught", o.NODE_500, ["/w/srv.mjs:2:38 TypeError: Cannot read properties of undefined (reading 'name')"], o.NODE_AGAIN],
  ["node, after words of its own", o.NODE_NAMED, ["/w/src/cart.js:9:11 Request failed: NotFound: no cart 17"], o.NODE_AGAIN],
  ["nodemon, the server fell over", o.NODEMON_CRASH, ["/w/srv.js:2:38 TypeError: Cannot read properties of undefined (reading 'name')"], o.NODEMON_AGAIN],
  ["tsx", o.TSX_BAD, ['/w/src/server.ts:5:13 Expected ";" but found "x"'], o.TSX_AGAIN],
  ["uvicorn", o.UVICORN_500, ["/w/main.py:2 ZeroDivisionError: division by zero"], o.UVICORN_AGAIN],
  ["uvicorn, a mistake in the text", o.UVICORN_SYNTAX, ["/w/main.py:1 SyntaxError: '(' was never closed"], o.UVICORN_AGAIN],
  ["flask", o.FLASK_500, ["/w/app.py:7 KeyError: 'total'"], o.FLASK_AGAIN],
  ["django", o.DJANGO_500, ["/w/shop/views.py:12 NameError: name 'totl' is not defined"], o.DJANGO_AGAIN],
  ["rails", o.RAILS_500, ["/w/app/controllers/carts_controller.rb:7 NameError: undefined local variable or method 'totl' for an instance of CartsController"], []],
  ["ruby", o.RUBY, ["/w/app.rb:2 NoMethodError: undefined method 'foo' for nil"], []],
  ["go", o.GO_500, ["/w/main.go:10 runtime error: index out of range [3] with length 0"], o.AIR_OK],
  ["air", o.AIR_BAD, ["/w/main.go:10:2 undefined: totl"], o.AIR_OK],
  ["cargo watch", o.CARGO_BAD, ["/w/src/main.rs:3:20 cannot find value 'totl' in this scope"], o.CARGO_OK],
  ["tsc", o.TSC_BAD, ["/w/src/cart.ts:1:14 Type 'string' is not assignable to type 'number'. (TS2322)"], o.TSC_OK],
];

describe("what it reads", () => {
  it.each(CASES)("%s", (_name, bad, says, good) => {
    const w = watch();
    w.print(bad);
    expect(w.list).toEqual(says);
    // Line by line, as it comes in when the program is slow.
    const slow = watch();
    for (const l of bad) slow.print([l]);
    expect(slow.list).toEqual(says);
    if (!good.length) return;
    w.print(good);
    expect(w.said).toBeNull();
  });

  it("reads no error out of what a healthy server prints", () => {
    const w = watch();
    w.print([
      "  ➜  Local:   http://localhost:5173/", "GET /src/cart.ts:1:2 200 4ms", "./src/cart.ts:4:10", "is a file", "Watching ./src/a.js 1:2", "[info] at /w/src/a.ts:3:4", "Error: 0", "listening (3000)",
      "INFO  File: report.csv:3:4", "WARNING in ./src/index.js 5:0-25", "export 'x' was not found", "/w/src/a.ts:3:1 took 5 ms", "panic mode off: no", "    at your service",
    ]);
    expect(w.list).toEqual([]);
  });
});

describe("how often, and what makes it go", () => {
  it("counts the same error instead of listing it again, also when its words hold another number each time", () => {
    const w = watch();
    w.print(o.NODE_500);
    const { mark } = w.said ?? {};
    w.print(o.NODE_500, ["GET / 500"], o.NODE_500);
    expect(w.said).toMatchObject({ mark, times: 3 });
    expect(w.list).toHaveLength(1);
    const carts = watch();
    for (const n of [17, 18, 19]) carts.print([`NotFoundError: no cart ${n}`, "    at cart (/w/src/cart.js:9:11)"]);
    expect(carts.said?.times).toBe(3);
    expect(carts.list).toEqual(["/w/src/cart.js:9:11 NotFoundError: no cart 17"]);
  });

  it("says nothing of an error that is all in packages", () => {
    const w = watch();
    w.print(["TypeError: x is not a function", "    at a (/w/node_modules/a/index.js:3:4)", "    at Server.emit (node:events:519:28)"], ["Traceback (most recent call last):", '  File "/usr/lib/python3.13/a.py", line 3, in b', "    c()", "ValueError: x"]);
    expect(w.said).toBeNull();
  });

  it("keeps a stack when only the build is fine again, and lets it go when what runs is new", () => {
    const w = watch("next dev");
    w.print(o.NEXT_RUN, [" ✓ Compiled /about in 300ms"]);
    expect(w.list).toHaveLength(1);
    w.print([" ✓ Compiled in 300ms"]);
    expect(w.said).toBeNull();
  });

  it("takes the errors of the newest build only, and keeps the old ones while it still builds", () => {
    const w = watch();
    w.print(o.TSC_BAD);
    const { mark } = w.said ?? {};
    w.print(["[6:50:00 PM] File change detected. Starting incremental compilation..."]);
    expect(w.list).toHaveLength(1);
    w.print(["src/price.ts(4,1): error TS2304: Cannot find name 'total'.", "[6:50:01 PM] Found 1 error. Watching for file changes."]);
    expect(w.list).toEqual(["/w/src/price.ts:4:1 Cannot find name 'total'. (TS2304)"]);
    expect(w.said?.mark).not.toBe(mark);
    const pack = watch();
    pack.print(o.WEBPACK_MISSING, o.WEBPACK_BABEL);
    expect(pack.list).toEqual(["/w/src/index.js:5:11 Unexpected token"]);
  });

  it("the same error after a restart is a new one: its line may read otherwise", () => {
    const w = watch();
    w.print(o.NODEMON_CRASH);
    const { mark } = w.said ?? {};
    w.print(o.NODEMON_AGAIN, o.NODEMON_CRASH);
    expect(w.said?.times).toBe(1);
    expect(w.said?.mark).not.toBe(mark);
  });

  it("stays away once dismissed, until the server started again; another error is still told", () => {
    const w = watch();
    w.print(o.UVICORN_500);
    w.dismiss();
    w.print(o.UVICORN_500);
    expect(w.said).toBeNull();
    w.print(o.FLASK_500);
    expect(w.list).toEqual(["/w/app.py:7 KeyError: 'total'"]);
    w.print(o.UVICORN_AGAIN, o.UVICORN_500);
    expect(w.list).toEqual(["/w/main.py:2 ZeroDivisionError: division by zero"]);
  });

  it("says since when the text it speaks of is the one on disk: a program runs what it read when it started", () => {
    const w = watch("node srv.mjs", 1000);
    w.print(o.NODE_500);
    expect(w.said?.since).toBe(1000);
    w.print(o.NODE_AGAIN, o.NODE_500);
    expect(w.said?.since).toBe(2020);
    const v = watch();
    v.print(o.VITE_BAD);
    expect(v.said?.since).toBe(2010);
  });
});
