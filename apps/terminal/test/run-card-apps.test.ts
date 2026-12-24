// What the run card hands over, read by the apps that get it: Files' rule for a name, Tables' own reader, and Notes' "Save to Notes".
import { expect, it } from "vitest";
import { requireLeafName } from "../../files/src/policy";
import { createInput, defaultMode, parseCapture } from "../../notes/src/capture/capture";
import { markdownHtml } from "../../notes/src/portable";
import { openTable } from "../../../ui/tables/src/file";
import type { CmdEntry } from "../src/cmdLog";
import { noteOf } from "../src/runcard/runNote";
import { readTable, type RunTable } from "../src/runcard/runTable";
import { csvOf, tableFileName } from "../src/runcard/tableFile";

const OUTPUT = `CONTAINER ID   IMAGE                STATUS                     PORTS                    NAMES
3f2a9c1b7d4e   nginx:1.27           Up 2 hours                 0.0.0.0:8080->80/tcp     web
c0ffee254b91   shop-worker          Exited (1) 2 minutes ago                            worker
000123456789   パン屋               Up 2 hours                 6379/tcp, 6380/tcp       <none>`;
const END = Date.UTC(2026, 11, 24, 14, 14);
const entry: CmdEntry = { n: 1, command: "docker ps --all", untold: null, cwd: "/w/shop", startedAt: END - 2000, endedAt: END, running: false, exit: 0, prompt: null, start: null, end: null, gap: 1, endCol: 0 };
const table = readTable(OUTPUT.split("\n")) as RunTable;

it("Files takes the name, and Tables shows every cell as the program printed it", async () => {
  const name = tableFileName(entry, END);
  expect(requireLeafName(name)).toBe(name);
  const file = await openTable(new TextEncoder().encode(csvOf(table)), name);
  const sheet = await file.sheet(0);
  expect(sheet.columns.map((c) => c.name)).toEqual(table.headers);
  expect(Array.from({ length: sheet.rows }, (_, r) => sheet.columns.map((_c, c) => sheet.text(r, c)))).toEqual(table.rows);
});

it("Notes opens its sheet with the whole run as a page, and draws the table", () => {
  const { title, text } = noteOf(entry, { text: OUTPUT, cut: false }, table, END);
  const c = parseCapture({ capture: { title, text, app: "Terminal", prefer: "page" } });
  if (!c) throw new Error("Notes found nothing to save");
  expect(defaultMode(c)).toBe("page");
  const saved = createInput(c, "page", "").text;
  expect(saved.split("\n")[0]).toBe("docker ps --all");
  const html = markdownHtml(saved);
  expect(html.match(/<tr>/g)).toHaveLength(4);
  for (const cell of ["CONTAINER ID", "0.0.0.0:8080-&gt;80/tcp", "パン屋", "&lt;none&gt;"]) expect(html).toContain(`>${cell}</t`);
});
