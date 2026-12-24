// What a running command says about its web server, with lines the servers really print.
import { describe, expect, it } from "vitest";
import { mayServe, servingIn, takenIn, takenWords } from "../src/serving";

const at = (...lines: string[]) => servingIn(lines)?.label ?? null;

describe("the words of a server", () => {
  it.each([
    ["Vite", "  ➜  Local:   http://localhost:5173/", "localhost:5173"],
    ["Next", "   - Local:        http://localhost:3000", "localhost:3000"],
    ["Next before 13", "ready - started server on 0.0.0.0:3000, url: http://localhost:3000", "localhost:3000"],
    ["Python", "Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...", "localhost:8000"],
    ["Python, IPv6", "Serving HTTP on :: port 8000 (http://[::]:8000/) ...", "localhost:8000"],
    ["Rails", "* Listening on http://127.0.0.1:3000", "localhost:3000"],
    ["Flask", " * Running on http://127.0.0.1:5000", "localhost:5000"],
    ["Django", "Starting development server at http://127.0.0.1:8000/", "localhost:8000"],
    ["Uvicorn", "INFO:     Uvicorn running on http://0.0.0.0:8000 (Press CTRL+C to quit)", "localhost:8000"],
    ["Gunicorn", "[2026-12-24 14:00:00 +0000] [12] [INFO] Listening at: http://127.0.0.1:8000 (12)", "localhost:8000"],
    ["PHP", "[Thu Dec 24 14:00:00 2026] PHP 8.3.1 Development Server (http://localhost:8080) started", "localhost:8080"],
    ["Hugo", "Web Server is available at http://localhost:1313/ (bind address 127.0.0.1)", "localhost:1313"],
    ["Parcel", "Server running at http://localhost:1234", "localhost:1234"],
    ["Astro", "┃ Local    http://localhost:4321/", "localhost:4321"],
    ["webpack", "<i> [webpack-dev-server] Loopback: http://localhost:8080/", "localhost:8080"],
    ["Jekyll", "    Server address: http://127.0.0.1:4000/", "localhost:4000"],
    ["Docusaurus", "[SUCCESS] Docusaurus website is running at: http://localhost:3000/", "localhost:3000"],
    ["Wrangler", "[wrangler:inf] Ready on http://localhost:8787", "localhost:8787"],
    ["Bun", "Started development server: http://localhost:3000", "localhost:3000"],
    ["Rocket", "Rocket has launched from http://127.0.0.1:8000", "localhost:8000"],
    ["Phoenix", "[info] Access DemoWeb.Endpoint at http://localhost:4000", "localhost:4000"],
    ["Fastify", `{"level":30,"msg":"Server listening at http://127.0.0.1:3000"}`, "localhost:3000"],
    ["Express", "Example app listening on port 3000", "localhost:3000"],
    ["Axum", "2026-12-24T14:00:00Z  INFO demo: listening on 127.0.0.1:3000", "localhost:3000"],
    ["Go", "2026/12/24 14:00:00 Listening on :8080", "localhost:8080"],
    ["Spring", "Tomcat started on port 8080 (http) with context path '/'", "localhost:8080"],
    ["another address of this computer", "Listening on http://127.0.0.2:8000/", "127.0.0.2:8000"],
    ["a name of this computer", "Listening on https://api.shop.localhost:8443/v1", "api.shop.localhost:8443"],
  ])("%s", (_, line, label) => { expect(at(line)).toBe(label); });

  it("takes the words of the line above an address that stands alone", () => {
    expect(at("Available on:", "  http://127.0.0.1:8080", "  http://192.168.1.20:8080")).toBe("localhost:8080");
    expect(at("See the docs:", "  http://127.0.0.1:8080")).toBeNull();
  });
  it("offers the local one of several, and opens its path", () => {
    expect(at("  ➜  Network: http://192.168.1.20:5173/", "  ➜  Local:   http://localhost:5173/app/")).toBe("localhost:5173");
    expect(servingIn(["  ➜  Local:   http://127.0.0.1:5173/app/"])?.url).toBe("http://localhost:5173/app/");
    expect(at("Listening on http://0.0.0.0:8000/ (http://localhost:8000/)")).toBe("localhost:8000");
  });
});

it.each([
  "✓ listens on http://localhost:3000 (4 ms)", "GET http://localhost:3000/ 200 in 4ms", "fetching http://localhost:3000/api", "see http://localhost:3000 for more",
  "expected server listening on http://localhost:3000", "Could not reach the server running at http://localhost:3000", "Running tests at http://localhost:3000",
  "Proxying requests, listening on http://localhost:3000", "Debugger listening on ws://127.0.0.1:9229/6a7b", "Listening on http://192.168.1.20:3000", "Listening on http://example.com:3000",
  "  ➜  Network: http://192.168.1.20:5173/", "listening on 192.168.1.20:3000", "LOG:  listening on IPv4 address \"127.0.0.1\", port 5432", "listening on 127.0.0.1:5432", "redis listening on port 7000",
  "Not listening on port 3000", "Listening on port 3000.example.com", "Ran 3000 tests",
])("a line that only mentions an address is not a server: %s", (line) => { expect(at(line)).toBeNull(); });

it.each([
  "Local: http://localhost:8888/tree?token=abc", "Local: http://user:pass@localhost:3000/", "Local: http://localhost:3000@evil.example/", "Local: http://localhost:3000/%2e%2e/x",
  "Local: http://localhost:3000/#key", "Local: http://localhost:3000/a1b2c3d4e5f6a7b8c9d0e1f2",
  "Listening on http://localhost:3000/ or http://localhost:3000/?auth=1",
])("a sign-in, a token or odd characters: %s", (line) => { expect(at(line)).toBeNull(); });

describe("the port is taken", () => {
  const taken = (line: string, command: string | null = null) => { const t = takenIn(line.split("\n"), command); return t && takenWords(t); };
  it.each([
    ["Error: listen EADDRINUSE: address already in use :::3000", "Port 3000 is already in use"],
    ["Error: listen EADDRINUSE: address already in use 127.0.0.1:3000", "Port 3000 is already in use"],
    ["Error: Port 5173 is already in use", "Port 5173 is already in use"],
    ["Something is already running on port 3000.", "Port 3000 is already in use"],
    ["Address already in use - bind(2) for \"127.0.0.1\" port 3000 (Errno::EADDRINUSE)", "Port 3000 is already in use"],
    ["2026/12/24 14:00:00 listen tcp :8080: bind: address already in use", "Port 8080 is already in use"],
    ["[Errno 98] error while attempting to bind on address ('127.0.0.1', 8000): address already in use", "Port 8000 is already in use"],
    ["Address already in use\nPort 5000 is in use by another program. Either identify and stop that program, or start the server with a different port.", "Port 5000 is already in use"],
    ["Error: That port is already in use.", "That port is already in use"],
    ["OSError: [Errno 98] Address already in use", "That port is already in use"],
  ])("%s", (line, words) => { expect(taken(line)).toBe(words); });
  it("knows which one Python's own server wanted", () => {
    expect(taken("OSError: [Errno 98] Address already in use", "python3 -m http.server 8123 --bind 127.0.0.1")).toBe("Port 8123 is already in use");
    expect(taken("OSError: [Errno 48] Address already in use", "python3 -m http.server")).toBe("Port 8000 is already in use");
  });
  it("says nothing when the server finds another port itself, or a test names one", () => {
    expect(taken("Port 5173 is in use, trying another one...")).toBeNull();
    expect(taken(" ⚠ Port 3000 is in use, using available port 3001 instead.")).toBeNull();
    expect(taken("✓ says port 3000 is already in use (2 ms)")).toBeNull();
  });
});

it("listens only to commands that start something on this computer", () => {
  for (const c of [null, "npm run dev", "PORT=3000 npx vite", "cargo run", "python3 -m http.server", "npm run build && npm start", "rails s", "docker compose up", "node server.js | tee dev.log", "./my-test-app"]) expect(mayServe(c), String(c)).toBe(true);
  for (const c of ["cat dev.log", "tail -f log/development.log", "ssh box npm run dev", "docker logs -f web", "docker run -p 8080:3000 web", "curl http://localhost:3000", "npm test", "npm run test:e2e", "npx vitest", "git log -p", "cat a | grep Local"]) expect(mayServe(c), c).toBe(false);
});
