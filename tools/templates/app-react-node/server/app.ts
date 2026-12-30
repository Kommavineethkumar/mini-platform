// __TITLE__'s server: Node.js with its built-in SQLite. Mini starts it, and only this app can reach it.
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";

/** A mistake to tell the person about, in plain words. */
export class Problem extends Error {}

type Ask = { db: DatabaseSync; query: URLSearchParams; body: Record<string, any>; parts: string[] };
/** Method, path (its groups are `parts`) and what to do. */
const routes: [string, RegExp, (ask: Ask) => unknown][] = [
  ["GET", /^\/items$/, ({ db, query }) => {
    const words = `%${query.get("q") ?? ""}%`;
    // A list that is cut says so: `total` is how many there are.
    return { items: db.prepare("SELECT id, name FROM items WHERE name LIKE ? ORDER BY id DESC LIMIT 200").all(words), ...db.prepare("SELECT count(*) AS total FROM items WHERE name LIKE ?").get(words) };
  }],
  ["POST", /^\/items$/, ({ db, body }) => {
    const name = String(body.name ?? "").trim();
    if (!name) throw new Problem("Give the item a name.");
    return { id: Number(db.prepare("INSERT INTO items (name) VALUES (?)").run(name).lastInsertRowid) };
  }],
];

export function open(folder: string): DatabaseSync {
  const path = join(folder, "data.db"), isNew = !existsSync(path);
  const db = new DatabaseSync(path);
  if (isNew) db.exec("PRAGMA auto_vacuum=FULL"); // it works only before the first table: what is deleted gives its room back, for when the app's space is full
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");
  return db;
}

/** One request: the status and the answer. Tests call this without a network. */
export function handle(db: DatabaseSync, method: string, target: string, body: Record<string, any> = {}): [number, unknown] {
  const url = new URL(target, "http://app");
  for (const [m, pattern, run] of routes) {
    const found = m === method ? pattern.exec(url.pathname) : null;
    if (!found) continue;
    db.exec("BEGIN");
    try {
      const out = run({ db, query: url.searchParams, body, parts: found.slice(1) });
      db.exec("COMMIT");
      return [200, out];
    } catch (e) {
      try { db.exec("ROLLBACK"); } catch {} // SQLite has done it already when the disk is full
      if (e instanceof Problem) return [400, { error: e.message }];
      if ((e as { errcode?: number }).errcode === 13) return [507, { error: "There is no room left on this computer, so this was not saved." }];
      throw e;
    }
  }
  return [404, { error: "There is no such page." }];
}

function serve(port: number, folder: string) {
  const db = open(folder);
  createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c)).on("end", () => {
      let status = 500, out: unknown = { error: "Something went wrong in the app's server." };
      try { [status, out] = handle(db, req.method ?? "GET", req.url ?? "/", JSON.parse(Buffer.concat(chunks).toString() || "{}")); } catch (e) { console.error(e); } // the program's own mistake: say it, and stay up
      const data = Buffer.from(JSON.stringify(out));
      res.writeHead(status, { "Content-Type": "application/json", "Content-Length": data.length }).end(data);
    });
  }).listen(port, "127.0.0.1");
}

const { values } = parseArgs({ options: { port: { type: "string" }, data: { type: "string" } }, strict: false });
if (values.port && values.data) serve(Number(values.port), String(values.data));
