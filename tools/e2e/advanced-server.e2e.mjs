// An app with its own server, from `mini app new` to its removal, in Mini's own window (docs/design/advanced-apps.md, way 1): the
// Python and the Node starter, each with an action of its own, a server that falls over, Mini started again under an open app, a second
// workspace, an update that changes the database, going back, turned off, and removed.
//   CHROME=/path/to/chromium node tools/e2e/advanced-server.e2e.mjs [--binary target/debug/mini] [--stack react-python|react-node]
// Needs Linux 6.12 or newer (Mini holds the server to its own files), python3 and Node 22.18 or newer. No package is fetched and no model
// is asked. Not exercised: Mini downloading Python or Node.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { check, done } from "./lib.mjs";
import { mini, must, project, sleep, until } from "./advanced-rig.mjs";

const only = process.argv.includes("--stack") ? process.argv[process.argv.indexOf("--stack") + 1] : undefined;
const EACH = {
  "react-python": {
    name: "shelf-py", title: "Shelf Py", test: ["python3", ["-m", "unittest", "discover", "-s", "server"]], file: "server/app.py",
    /** A route that ends the server half way through its answer. */
    odd: (s) => s.replace("        def answer(self):\n", '        def answer(self):\n            if self.path == "/items?q=fall":\n                self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", "9999"); self.end_headers(); self.wfile.write(b\'{"items": []\'); self.wfile.flush(); os._exit(3)\n'),
    wider: (s) => s.replace("    return db\n", '    if db.execute("PRAGMA user_version").fetchone()[0] < 1:\n        with db:\n            db.execute("ALTER TABLE items ADD COLUMN size TEXT NOT NULL DEFAULT \'M\'")\n            db.execute("PRAGMA user_version = 1")\n    return db\n').replace("SELECT id, name FROM", "SELECT id, name || ' ' || size AS name FROM"),
  },
  "react-node": {
    name: "shelf-js", title: "Shelf Js", test: [process.execPath, ["--test", "server/app.test.ts"]], file: "server/app.ts",
    odd: (s) => s.replace("  createServer((req, res) => {\n", '  createServer((req, res) => {\n    if (req.url === "/items?q=fall") { res.writeHead(200, { "Content-Type": "application/json", "Content-Length": 9999 }).write(\'{"items": []\', () => process.exit(3)); return; }\n'),
    wider: (s) => s.replace("  return db;\n", '  if ((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version < 1) db.exec("ALTER TABLE items ADD COLUMN size TEXT NOT NULL DEFAULT \'M\'; PRAGMA user_version = 1");\n  return db;\n').replace("SELECT id, name FROM", "SELECT id, name || ' ' || size AS name FROM"),
  },
};

const problems = [];
for (const [stack, it] of Object.entries(EACH).filter(([s]) => !only || s === only)) {
  console.log(`${stack}:`);
  const ns = it.name.replace("-", ""), id = `dev.local.${it.name}`;
  let p, m;
  try {
    p = project(it.name, stack);
    m = await mini(id, it.title);
    let first, second, one, two;
    await check("the starter passes its own tests, is built, checked and packed, and its action runs in a throwaway Mini", async () => {
      p.run(...it.test);
      p.edit(it.file, it.odd);
      p.edit("src/worker.js", (s) => s.replace("export default {\n", `export default {\n  "${ns}.items.add.v1": (input, ctx) => server(ctx, "POST", "/items", input),\n`));
      p.edit("manifest.json", (s) => { const v = JSON.parse(s); v.actions.push({ id: `${ns}.items.add.v1`, title: "Add an item", description: "Adds one item.", input: { type: "object", properties: { name: { type: "string" } }, required: ["name"] }, output: { type: "object" }, sideEffect: "local", handler: "worker" }); return JSON.stringify(v); });
      first = p.pack("0.1.0");
      const out = JSON.parse(p.run(m.host.binary, ["app", "call", ".", `${ns}.items.list.v1`, "{}"]));
      must(out.status === "ok" && out.output.total === 0, out);
    });

    await check("the throwaway Mini to look at it in is gone when it is stopped, and says so when its port is taken", async () => {
      const trial = spawn(m.host.binary, ["app", "try", "."], { cwd: p.dir, stdio: ["ignore", "pipe", "ignore"] });
      let said = "";
      trial.stdout.on("data", (d) => { said += d; });
      const { url } = JSON.parse(await until("its address", () => said.includes("\n") && said, 20_000)), { origin, port } = new URL(url);
      must((await fetch(origin)).status === 200, "it does not answer");
      const second = spawnSync(m.host.binary, ["app", "try", ".", "--port", port], { cwd: p.dir, encoding: "utf8", timeout: 10_000 });
      must(second.status === 1 && second.stderr.includes(`Port ${port} is in use`), second.stderr);
      trial.kill("SIGTERM");
      await until("it to be gone", () => fetch(origin).then(() => false, () => true));
    });

    await check("it is added after a review that says what its server may do, and keeps what is typed", async () => {
      const review = await m.install(first);
      must(review.capabilities.some((c) => /cannot reach the internet/.test(c.label)) && !review.warning, review);
      await m.open();
      await m.add("Tea");
      await m.shows("Tea");
    });

    await check("the agent's action reaches the same data, and a wrong ask is told as one, not as a fault of the app", async () => {
      must((await m.action(`${ns}.items.add.v1`, { name: "Rice" })).status === "ok", "the action failed");
      must((await m.action(`${ns}.items.list.v1`)).output.items.map((i) => i.name).join() === "Rice,Tea", "the action does not see both");
      const { error } = await m.action(`${ns}.items.add.v1`, { name: " " });
      must(error?.code === "invalid_input" && error.message === "Give the item a name.", error);
    });

    await check("a server that falls over half way through its answer is an error, and starts again with its data", async () => {
      const { error } = await m.action(`${ns}.items.list.v1`, { q: "fall" });
      must(/stopped in the middle of its answer/.test(error?.message ?? ""), error);
      await m.app().getByText(/stopped unexpectedly \(exit code 3\)/).waitFor();
      await m.app().getByRole("button", { name: "Try again" }).click();
      await m.shows("Rice", "Tea");
    });

    await check("an app that stayed open while Mini was started again goes on working", async () => {
      await m.host.restart();
      await sleep(1500);
      await m.add("Salt");
      await m.shows("Salt", "Rice", "Tea");
    });

    await check("another workspace has its own data, and the first is as it was", async () => {
      one = m.host.workspaceId;
      two = (await m.call("POST", "/api/v1/local/workspaces", { name: "Second", folder: join(m.profile(), "..") })).body.id;
      await m.switchTo(two);
      await m.app().getByLabel("New item").waitFor();
      await m.shows();
      await m.add("Only here");
      await m.shows("Only here");
      await m.switchTo(one);
      await m.shows("Salt", "Rice", "Tea");
    });

    await check("an update brings the data into its new shape under the open app, and going back brings the earlier data", async () => {
      p.edit(it.file, it.wider);
      second = p.pack("0.2.0", 1);
      await m.install(second);
      await m.shows("Salt M", "Rice M", "Tea M");
      await m.add("Oats");
      await m.shows("Oats M", "Salt M", "Rice M", "Tea M");
      await m.back();
      await m.shows("Salt", "Rice", "Tea");
    });

    await check("turned off, nothing of it runs; removed with its data, nothing stays behind", async () => {
      // Its working folder is its data.
      const running = () => readdirSync("/proc").some((n) => { try { return readlinkSync(`/proc/${n}/cwd`).startsWith(join(m.profile(), "services", id)); } catch { return false; } });
      must(running(), "its server should run now");
      must((await m.call("POST", `/api/v1/apps/${id}/disable`)).status < 300, "it was not turned off");
      await until("its server to end", () => !running());
      must((await m.call("DELETE", `/api/v1/apps/${id}?purge=1`)).status < 300, "it was not removed");
      await until("its data to go", () => !existsSync(join(m.profile(), "services", id)) && !existsSync(join(m.profile(), "service-copies", id)));
    });
    problems.push(...m.problems);
  } finally {
    await m?.close();
    p?.gone();
  }
}
done(problems);
