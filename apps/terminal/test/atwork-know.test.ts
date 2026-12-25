import { describe, expect, it } from "vitest";
import { recognise, serverName } from "../src/atwork/know";
import { countFailed, watching } from "../src/atwork/results";
import { insideOf, projectHint, projectOf } from "../src/atwork/place";

describe("what a command is, in words", () => {
  const TABLE: [string, string | null][] = [
    // servers
    ["npm run dev", "server: Dev server"], ["pnpm dev", "server: Dev server"], ["pnpm --filter web dev", "server: Dev server"], ["yarn dev --port 3000", "server: Dev server"], ["npm start", "server: npm start"], ["npx vite --host", "server: Vite"],
    ["./node_modules/.bin/vite", "server: Vite"], [".\\node_modules\\.bin\\vite.cmd dev", "server: Vite"], ["PORT=3000 next dev", "server: Next.js"], ["python manage.py runserver", "server: Django"], ["python3 -m http.server 8000", "server: File server"],
    ["bundle exec rails s", "server: Rails"], ["uv run uvicorn app:main --reload", "server: Uvicorn"], ["php artisan serve", "server: Laravel"], ["make dev", "server: Dev server"], ["npm run dev 2>&1 | tee dev.log", "server: Dev server"], ["npx vite build", "build: Build"],
    // tests
    ["npm test", "tests: Tests"], ["npm t -- price", "tests: Tests"], ["pnpm run test:e2e", "tests: Tests"], ["npx vitest run test/a.test.ts", "tests: Tests"], ["npx vitest@latest", "tests: Tests"], ["cd web && npm ci && npm test", "tests: Tests"], ["cargo nextest run", "tests: Tests"],
    ["cargo test --workspace", "tests: Tests"], ["go test ./...", "tests: Tests"], ["python -m pytest -x", "tests: Tests"], [".venv/bin/python -m unittest", "tests: Tests"], ["node --test", "tests: Tests"], ["bun test", "tests: Tests"], ["./gradlew test", "tests: Tests"], ["make test", "tests: Tests"], ["dotnet test", "tests: Tests"],
    // checks and builds
    ["npx tsc -p tsconfig.json --noEmit", "check: Type check"], ["pnpm typecheck", "check: Type check"], ["cargo check", "check: Type check"], ["npm run lint -- --fix", "check: Lint"], ["ruff check .", "check: Lint"], ["ruff format .", "program: ruff format"], ["npm run check", "check: npm run check"], ["cargo clippy", "check: Lint"],
    ["npm run build", "build: Build"], ["cargo build --release", "build: Build"], ["make", "build: Build"], ["make -j 8 deploy", "program: make deploy"], ["docker build -t shop .", "build: Container image"],
    // packages, git
    ["npm i", "install: Packages"], ["pnpm install --frozen-lockfile", "install: Packages"], ["yarn", "install: Packages"], ["pip install -r requirements.txt", "install: Packages"], ["sudo apt-get install -y jq", "install: Packages"], ["git push origin main", "git: git push"], ["git -C ../web pull", "git: git pull"], ["gh pr create --title 'My key'", "git: gh pr create"],
    // where a person is
    ["psql shop", "database: Database shop"], ["psql -h db -U ana -d shop", "database: Database shop"], ["psql postgres://ana:hunter2@db.example/shop?ssl=1", "database: Database shop"], ["mysql -u root -phunter2 shop", "database: Database shop"], ["sqlite3 data/app.db", "database: Database app.db"], ["redis-cli", "database: Redis console"],
    ["ssh build-box", "remote: On build-box"], ["ssh -i ~/.ssh/id -p 2222 ana@build-box.example", "remote: On build-box.example"], ["docker compose up", "containers: docker compose up"], ["docker compose -f dev.yml up -d", "containers: docker compose up"], ["docker compose logs -f api", "log: Container logs"],
    ["vim src/app.ts", "editor: Editing app.ts"], ["nvim", "editor: Neovim"], ["nvim .", "editor: Neovim"], ["sudo -u www vim +12 /etc/hosts", "editor: Editing hosts"], ["tail -f logs/server.log", "log: Following server.log"], ["tail -n 100 -F a.log | grep x", "log: Following a.log"], ["journalctl -fu nginx.service", "log: System log"], ["less README.md", "log: Reading README.md"], ["man git", "log: Manual: git"],
    // nobody listed these
    ["make deploy", "program: make deploy"], ["terraform apply -auto-approve", "program: terraform apply"], ["node tools/slow.mjs", "program: node slow.mjs"], ["./deploy.sh staging", "program: deploy.sh staging"], ["bash scripts/deploy.sh staging", "program: deploy.sh staging"], ["sleep 30", "program: sleep 30"], ["python", "program: Python console"], ["python train.py --lr 0.1", "program: python train.py"], ["zsh", "program: Another shell (zsh)"], ["/opt/My\\ Tools/run now", "program: run now"],
    ["curl https://api.example.com/v1/things?key=abc", "program: curl api.example.com"], ["C:\\tools\\ffmpeg.exe -i a.mp4", "program: ffmpeg"], ["ls && echo done", "program: ls"],
    // nothing to say
    ["", null], ["   ", null], ["# only a remark", null], ["npm run dev &", null], ["FOO=bar", null],
  ];
  for (const [line, want] of TABLE) it(line || "(nothing)", () => { const d = recognise(line); expect(d && `${d.kind}: ${d.name}`).toBe(want); });

  it("gives nothing away: a line with a secret is called by its program alone", () => {
    for (const line of ["deploy TOKEN=abc123 now", "vault login --token s.1234", "curl -H 'Authorization: Bearer abc' https://x.example", "tool https://ana:hunter2@x.example/a"]) {
      expect(recognise(line)?.name).toMatch(/^(?:deploy|vault|curl|tool)$/);
    }
    expect(recognise("tool sk4f9a8b7c6d5e4f3a2b1c")?.name).toBe("tool"); // looks like a key, whatever it is
    expect(recognise("API_KEY=abc npm test")).toEqual({ kind: "tests", name: "Tests" });
  });
  it("stays short, and reads a very long or badly quoted line", () => {
    expect(recognise(`run ${"x".repeat(5000)}`)?.name).toBe("run");
    expect(recognise("echo 'never closed && npm test")?.name).toBe("echo");
    expect((recognise(`ssh ${"a".repeat(300)}`)?.name ?? "").length).toBeLessThanOrEqual(40);
  });
  it("knows a server by what it says when a script started it", () => {
    expect(serverName(["", "  VITE v7.1.4  ready in 312 ms"])).toBe("Vite");
    expect(serverName(["Django version 5.0, using settings 'x'"])).toBe("Django");
    expect(serverName(["listening"])).toBeNull();
  });
});

describe("how many tests failed", () => {
  const T: [string, string, number | null][] = [
    ["Vitest", " Test Files  1 failed | 3 passed (4)\n      Tests  2 failed | 41 passed (43)\n   Start at  11:20", 2], ["Vitest, all well", "      Tests  43 passed (43)", null], ["Jest", "Test Suites: 1 failed, 1 total\nTests:       3 failed, 1 skipped, 7 passed, 11 total", 3],
    ["cargo, two crates", "test result: FAILED. 5 passed; 2 failed; 0 ignored\ntest result: FAILED. 1 passed; 1 failed; 0 ignored", 3], ["node", "ℹ tests 9\nℹ pass 7\nℹ fail 2\nℹ cancelled 0", 2], ["node, TAP", "# pass 7\n# fail 2", 2], ["pytest", "======= 2 failed, 5 passed, 1 error in 0.12s =======", 3],
    ["Mocha", "  5 passing (20ms)\n  2 failing", 2], ["Bun", " 5 pass\n 2 fail", 2], ["Playwright", "  2 failed\n    a.spec.ts:3\n  14 passed (3s)", 2], ["RSpec", "7 examples, 2 failures", 2], ["PHPUnit", "Tests: 7, Assertions: 9, Failures: 2, Errors: 1.", 3], ["Maven", "Tests run: 7, Failures: 2, Errors: 1, Skipped: 0", 3],
    [".NET", "Failed!  - Failed:     2, Passed:     5, Skipped:     0", 2], ["Gradle", "7 tests completed, 2 failed", 2], ["unittest", "FAILED (failures=2, errors=1)", 3], ["Deno", "FAILED | 5 passed | 2 failed (12ms)", 2], ["go", "--- FAIL: TestA (0.00s)\n    --- FAIL: TestA/x (0.00s)\n--- FAIL: TestB (0.00s)\nFAIL", 2], ["nothing", "Segmentation fault", null],
  ];
  for (const [name, out, want] of T) it(name, () => expect(countFailed(out.split("\n"))).toBe(want));
  it("knows a runner that waits for the next change", () => {
    expect(watching([" Tests  2 failed (2)", "", " FAIL  Tests failed. Watching for file changes...", "       press h to show help, press q to quit"])).toBe(true);
    expect(watching(["Tests  2 failed (2)"])).toBe(false);
  });
});

describe("which project a folder is in", () => {
  const T: [string, string | null, string?][] = [
    ["/home/ana/code/shop", "shop", ""], ["/home/ana/code/shop/src/ui", "shop", "src/ui"], ["/home/ana/shop/packages/ui", "shop", "packages/ui"], ["/Users/ana/Documents/GitHub/shop/apps/web", "shop", "apps/web"], ["/home/ana/src/github.com/shop", "shop", ""], ["/home/ana/code", "code", ""], ["/home/ana", "Home folder", ""], ["/root/shop", "shop", ""],
    ["C:\\Users\\ana\\code\\shop\\src", "shop", "src"], ["C:\\Users\\ana", "Home folder", ""], ["D:\\work\\shop", "shop", ""], ["/srv/shop/src", "shop", "src"], ["/tmp/x/shop", "shop", ""], ["/tmp/x/shop/packages/ui", "shop", "packages/ui"], ["/", "/", ""], ["", null],
  ];
  for (const [cwd, name, inside] of T) it(cwd || "(no folder)", () => { const p = projectOf(cwd); expect(p?.name ?? null).toBe(name); if (p) expect(insideOf(cwd, p)).toBe(inside); });
  it("learns from where the project's own commands run", () => {
    expect(projectOf("/home/ana/stuff/shop/src")?.name).toBe("stuff");
    const seen = projectHint("/home/ana/stuff/shop", "npm test");
    expect(seen).toBe("/home/ana/stuff/shop");
    expect(projectOf("/home/ana/stuff/shop/src", [seen ?? ""])?.name).toBe("shop");
    // npm looks above a folder inside a project, so this says nothing new.
    expect(projectHint("/home/ana/stuff/shop/src", "npm test")).toBeNull();
    expect(projectHint("/home/ana/code/shop", "npm test")).toBeNull();
    expect(projectHint("/home/ana/code/shop/web", "npm test")).toBeNull();
    // A folder at home that is a project itself, and what is in it stays with it.
    expect(projectHint("/home/ana/shop", "npm test")).toBe("/home/ana/shop");
    expect(projectHint("/home/ana/shop/web", "npm test", ["/home/ana/shop"])).toBeNull();
    expect(projectHint("/home/ana/stuff", "npm install -g x")).toBeNull();
    expect(projectHint("/home/ana/stuff/shop", "ls")).toBeNull();
  });
});
