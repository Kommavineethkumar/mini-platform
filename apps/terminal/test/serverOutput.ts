// What servers and watchers really print. Vite 7, esbuild, node --watch, uvicorn, http.server, Go and Ruby were captured from the
// programs; the others are written after their documentation and source (webpack, Next, nodemon, tsx, Flask, Django, Rails, air, cargo watch).
const text = (s: TemplateStringsArray, ...v: unknown[]) => String.raw(s, ...v).replace(/^\n/, "").split("\n");

export const VITE_BAD = text`
6:49:14 PM [vite] Internal server error: Transform failed with 1 error:
/w/src/cart.ts:1:23: ERROR: Expected ";" but found "1"
  Plugin: vite:esbuild
  File: /w/src/cart.ts:1:23
  
  Expected ";" but found "1"
  1  |  export const total = 1 1;
     |                         ^
  2  |  
  
      at failureErrorWithLog (/w/node_modules/esbuild/lib/main.js:1752:15)
      at Socket.emit (node:events:519:28)`;
export const VITE_BABEL = text`
6:49:14 PM [vite] (client) Pre-transform error: /w/src/App.tsx: Unexpected token (11:9)
  Plugin: vite:react-babel
  File: /w/src/App.tsx:11:9
  9  |    return (
  10 |      <main>
     |      ^
      at toParseErrorConstructor (/w/node_modules/@babel/parser/lib/index.js:360:19)
6:49:14 PM [vite] Internal server error: /w/src/App.tsx: Unexpected token (11:9)
  Plugin: vite:react-babel
  File: /w/src/App.tsx:11:9`;
export const VITE_IMPORT = text`
6:49:15 PM [vite] Internal server error: Failed to resolve import "./nope" from "src/cart.ts". Does the file exist?
  Plugin: vite:import-analysis
  File: /w/src/cart.ts?t=1735066155:1:14
  1  |  import x from "./nope";
     |                 ^
      at TransformPluginContext._formatLog (file:///w/node_modules/vite/dist/node/chunks/config.js:30:9)`;
export const VITE_SSR = text`
6:49:15 PM [vite] Internal server error: user is not defined
      at render (/w/src/entry-server.tsx:5:10)
      at file:///w/node_modules/vite/dist/node/chunks/config.js:30:9`;
export const VITE_UPDATE = ["6:49:17 PM [vite] (client) hmr update /src/main.ts (x2)"];

export const NEXT_SYNTAX = text`
 ○ Compiling / ...
 ⨯ ./app/(shop)/page.tsx
Error:   × Unexpected token 'main'. Expected jsx identifier
   ╭─[/w/app/(shop)/page.tsx:4:1]
 1 │ export default function Page() {
   ╰────

Caused by:
    Syntax Error

Import trace for requested module:
./app/(shop)/page.tsx
 GET / 500 in 212ms`;
export const NEXT_MISSING = text`
 ⨯ ./app/page.tsx:3:1
Module not found: Can't resolve './nope'
  1 | import x from "./y";
> 3 | import z from "./nope";
    | ^

https://nextjs.org/docs/messages/module-not-found`;
export const NEXT_FAILED = text`
Failed to compile.

./pages/index.js:3:0
Module not found: Can't resolve './nope'`;
export const NEXT_RUN = text`
 ⨯ TypeError: Cannot read properties of undefined (reading 'name')
    at Page (app/page.tsx:12:15)
  10 |   const user = undefined;
> 12 |   return <main>{user.name}</main>;
     |               ^ {
  digest: '2338942434'
}
 GET / 500 in 45ms`;
export const NEXT_RUN_14 = text`
 ⨯ app/page.tsx (12:15) @ Page
 ⨯ TypeError: Cannot read properties of undefined (reading 'name')
    at Page (./app/page.tsx:20:102)
    at stringify (<anonymous>)`;

export const WEBPACK_MISSING = text`
assets by status 1.2 MiB [cached] 1 asset
ERROR in ./src/index.js 5:0-25
Module not found: Error: Can't resolve './nope' in '/w/src'
resolve './nope' in '/w/src'

webpack 5.89.0 compiled with 1 error in 52 ms`;
export const WEBPACK_BABEL = text`
ERROR in ./src/index.js
Module build failed (from ./node_modules/babel-loader/lib/index.js):
SyntaxError: /w/src/index.js: Unexpected token (5:10)

  3 | const a = 1;
> 5 | const b = ;
    |           ^
    at constructor (/w/node_modules/@babel/parser/lib/index.js:360:19)

webpack 5.89.0 compiled with 1 error in 52 ms`;
export const WEBPACK_TS = text`
ERROR in ./src/index.ts:5:7
TS2322: Type 'string' is not assignable to type 'number'.
  > 5 | const a: number = "x";
      |       ^

webpack 5.89.0 compiled with 1 error in 52 ms`;
export const WEBPACK_LOADER = text`
ERROR in /w/src/index.ts
./src/index.ts 5:6-7
[tsl] ERROR in /w/src/index.ts(5,7)
      TS2322: Type 'string' is not assignable to type 'number'.

webpack 5.89.0 compiled with 1 error in 52 ms`;
export const WEBPACK_OK = ["webpack 5.89.0 compiled successfully in 31 ms"];

export const ESBUILD_BAD = text`
[watch] build started (change: "src/cart.ts")
✘ [ERROR] Expected ";" but found "1"

    src/cart.ts:1:23:
      1 │ export const total = 1 1;
        │                        ^
        ╵                        ;

1 error
[watch] build finished`;
export const ESBUILD_OK = ['[watch] build started (change: "src/cart.ts")', "[watch] build finished"];

export const NODE_500 = text`
TypeError: Cannot read properties of undefined (reading 'name')
    at handler (/w/node_modules/express/lib/router/layer.js:95:5)
    at boom (file:///w/srv.mjs:2:38)
    at Server.<anonymous> (file:///w/srv.mjs:5:9)
    at Server.emit (node:events:519:28)`;
export const NODE_NAMED = text`
Request failed: NotFound: no cart 17
    at async cart (/w/src/cart.js:9:11)
    at async /w/src/app.js:20:3 {
  status: 404,
  [cause]: Error: no row
      at query (/w/src/db.js:3:1)
}`;
export const NODE_CRASH = text`
/w/srv.js:2
function boom(req) { return req.user.name; }
                                     ^

TypeError: Cannot read properties of undefined (reading 'name')
    at boom (/w/srv.js:2:38)
    at Timeout._onTimeout (/w/srv.js:4:46)
    at listOnTimeout (node:internal/timers:585:17)

Node.js v22.24.0`;
export const NODE_AGAIN = ["Restarting 'srv.js'", "Listening on http://localhost:3000"];
export const NODEMON_CRASH = [...NODE_CRASH, "[nodemon] app crashed - waiting for file changes before starting..."];
export const NODEMON_AGAIN = ["[nodemon] restarting due to changes...", "[nodemon] starting `node srv.js`"];
export const TSX_BAD = text`
/w/node_modules/esbuild/lib/main.js:1472
  let error = new Error(text);
              ^

Error: Transform failed with 1 error:
/w/src/server.ts:5:12: ERROR: Expected ";" but found "x"
    at failureErrorWithLog (/w/node_modules/esbuild/lib/main.js:1472:15) {
  errors: [Getter/Setter]
}

Node.js v22.24.0`;
export const TSX_AGAIN = ["6:49:17 PM [tsx] change in ./src/server.ts Restarting..."];

export const UVICORN_500 = text`
ERROR:    Exception in ASGI application
Traceback (most recent call last):
  File "/usr/local/lib/python3.13/dist-packages/uvicorn/protocols/http/h11_impl.py", line 411, in run_asgi
    result = await app(  # type: ignore[func-returns-value]
             ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  File "/w/main.py", line 6, in app
    boom()
    ~~~~^^
  File "/w/main.py", line 2, in boom
    return 1 / 0
           ~~^~~
ZeroDivisionError: division by zero
INFO:     127.0.0.1:60612 - "GET / HTTP/1.1" 500 Internal Server Error`;
export const UVICORN_SYNTAX = text`
Process SpawnProcess-2:
Traceback (most recent call last):
  File "/usr/lib/python3.13/multiprocessing/process.py", line 313, in _bootstrap
    self.run()
  File "<frozen importlib._bootstrap>", line 488, in _call_with_frames_removed
  File "/w/main.py", line 1
    def x(
         ^
SyntaxError: '(' was never closed`;
export const UVICORN_AGAIN = ["WARNING:  StatReload detected changes in 'main.py'. Reloading...", "INFO:     Shutting down", "INFO:     Started server process [9950]"];
export const FLASK_500 = text`
[2026-12-24 18:49:44,100] ERROR in app: Exception on / [GET]
Traceback (most recent call last):
  File "/w/.venv/lib/python3.12/site-packages/flask/app.py", line 1473, in wsgi_app
    response = self.full_dispatch_request()
  File "/w/app.py", line 7, in index
    return cart["total"]
KeyError: 'total'
127.0.0.1 - - [24/Dec/2026 18:49:44] "GET / HTTP/1.1" 500 -`;
export const FLASK_AGAIN = [" * Detected change in '/w/app.py', reloading", " * Restarting with stat", " * Debugger is active!"];
export const DJANGO_500 = text`
Internal Server Error: /cart
Traceback (most recent call last):
  File "/w/.venv/lib/python3.12/site-packages/django/core/handlers/exception.py", line 55, in inner
    response = get_response(request)
  File "/w/shop/views.py", line 12, in cart
    return render(request, "cart.html", {"total": totl})
NameError: name 'totl' is not defined
[24/Dec/2026 18:49:44] "GET /cart HTTP/1.1" 500 62000`;
export const DJANGO_AGAIN = ["/w/shop/views.py changed, reloading.", "Watching for file changes with StatReloader"];
export const RAILS_500 = text`
Completed 500 Internal Server Error in 5ms (ActiveRecord: 0.0ms | Allocations: 1200)

  
NameError (undefined local variable or method 'totl' for an instance of CartsController):
  
app/controllers/carts_controller.rb:7:in 'CartsController#index'`;
export const RUBY = ["/w/app.rb:2:in 'Object#a': undefined method 'foo' for nil (NoMethodError)"];

export const GO_500 = text`
2026/12/24 18:49:44 http: panic serving 127.0.0.1:60758: runtime error: index out of range [3] with length 0
goroutine 7 [running]:
net/http.(*conn).serve.func1()
        /usr/local/go1.27.5/src/net/http/server.go:1963 +0xbb
panic({0x9439f8?, 0x3340d76763c0?})
        /usr/local/go1.27.5/src/runtime/panic.go:859 +0x125
main.h({0x3340d77d5ab8?, 0x48a332?}, 0x3340d77d5ab8?)
        /w/main.go:10 +0x9
net/http.HandlerFunc.ServeHTTP(0x9a51e0?, {0x9567e0?, 0x3340d77de000?}, 0x618bba?)
        /usr/local/go1.27.5/src/net/http/server.go:2362 +0x29`;
export const AIR_BAD = ["main.go has changed", "building...", "# example.com/shop", "./main.go:10:2: undefined: totl", "failed to build, error: exit status 1"];
export const AIR_OK = ["main.go has changed", "building...", "running..."];
export const CARGO_BAD = text`
[Running 'cargo check']
error[E0425]: cannot find value 'totl' in this scope
 --> src/main.rs:3:20
  |
3 |     println!("{}", totl);
  |                    ^^^^ not found in this scope

error: could not compile 'shop' (bin "shop") due to 1 previous error
[Finished running. Exit status: 101]`;
export const CARGO_OK = ["[Running 'cargo check']", "    Checking shop v0.1.0 (/w)", "    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.10s", "[Finished running. Exit status: 0]"];
export const TSC_BAD = ["[6:49:17 PM] File change detected. Starting incremental compilation...", "", "src/cart.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.", "", "[6:49:17 PM] Found 1 error. Watching for file changes."];
export const TSC_OK = ["[6:49:19 PM] File change detected. Starting incremental compilation...", "", "[6:49:19 PM] Found 0 errors. Watching for file changes."];
