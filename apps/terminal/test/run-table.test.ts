// The table in an output, on what real programs print: both ways, because a wrong table is worse than none.
import { describe, expect, it } from "vitest";
import { readTable } from "../src/runcard/runTable";

const of = (text: string, cut = false) => readTable(text.replace(/^\n/, "").replace(/\n$/, "").split("\n"), cut);
/** The rows under their headings, which reads better in a failure than two lists. */
const things = (text: string) => { const t = of(text); return t?.rows.map((r) => Object.fromEntries(t.headers.map((h, i) => [h, r[i]]))); };

const DOCKER = `
CONTAINER ID   IMAGE                COMMAND                  CREATED         STATUS                     PORTS                                       NAMES
3f2a9c1b7d4e   nginx:1.27           "/docker-entrypoint.…"   2 hours ago     Up 2 hours                 0.0.0.0:8080->80/tcp, :::8080->80/tcp       web
9be01c77aa52   postgres:17-alpine   "docker-entrypoint.s…"   2 hours ago     Up 2 hours (healthy)       5432/tcp                                    db
c0ffee254b91   shop-worker          "node worker.js"         3 minutes ago   Exited (1) 2 minutes ago                                               worker
`;
const PS = `
USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND
root           1  0.0  0.0 169404 13140 ?        Ss   Dec23   0:04 /sbin/init splash
root           2  0.0  0.0      0     0 ?        S    Dec23   0:00 [kthreadd]
systemd+     812  0.0  0.0  25532 12800 ?        Ss   Dec23   0:01 /lib/systemd/systemd-resolved
pat        20417 12.4  3.1 22334455 512340 pts/0 Sl+  10:02   1:12 node --max-old-space-size=4096 server.js --port 3000
pat        20533  0.0  0.0  12080  3400 pts/1    R+   10:14   0:00 ps aux
`;
const DF = `
Filesystem      Size  Used Avail Use% Mounted on
udev            7.8G     0  7.8G   0% /dev
/dev/nvme0n1p2  468G  213G  232G  48% /
tmpfs           7.9G   12M  7.9G   1% /dev/shm
/dev/nvme0n1p1  511M  6.1M  505M   2% /boot/efi
`;

describe("a table that lines up", () => {
  it("docker ps: headings of two words, an empty cell, ages and states with spaces in them", () => {
    expect(of(DOCKER)?.headers).toEqual(["CONTAINER ID", "IMAGE", "COMMAND", "CREATED", "STATUS", "PORTS", "NAMES"]);
    expect(of(DOCKER)?.rows).toEqual([
      ["3f2a9c1b7d4e", "nginx:1.27", '"/docker-entrypoint.…"', "2 hours ago", "Up 2 hours", "0.0.0.0:8080->80/tcp, :::8080->80/tcp", "web"],
      ["9be01c77aa52", "postgres:17-alpine", '"docker-entrypoint.s…"', "2 hours ago", "Up 2 hours (healthy)", "5432/tcp", "db"],
      ["c0ffee254b91", "shop-worker", '"node worker.js"', "3 minutes ago", "Exited (1) 2 minutes ago", "", "worker"],
    ]);
  });
  it("docker ps with one container and no ports at all", () => {
    expect(things(`
CONTAINER ID   IMAGE     COMMAND        CREATED         STATUS         PORTS     NAMES
3f2a9c1b7d4e   busybox   "sleep 9999"   7 seconds ago   Up 6 seconds             nice_name
`)).toEqual([{ "CONTAINER ID": "3f2a9c1b7d4e", IMAGE: "busybox", COMMAND: '"sleep 9999"', CREATED: "7 seconds ago", STATUS: "Up 6 seconds", PORTS: "", NAMES: "nice_name" }]);
  });
  it("docker stats: a heading with a bar and spaces in it", () => {
    const t = of(`
CONTAINER ID   NAME      CPU %     MEM USAGE / LIMIT     MEM %     NET I/O           BLOCK I/O         PIDS
3f2a9c1b7d4e   web       0.02%     12.5MiB / 1.944GiB    0.63%     1.2kB / 0B        4.1MB / 0B        5
9be01c77aa52   db        1.13%     87.2MiB / 1.944GiB    4.38%     5.6MB / 3.2MB     12MB / 45.1MB     17
`);
    expect(t?.headers).toEqual(["CONTAINER ID", "NAME", "CPU %", "MEM USAGE / LIMIT", "MEM %", "NET I/O", "BLOCK I/O", "PIDS"]);
    expect(t?.rows[1]).toEqual(["9be01c77aa52", "db", "1.13%", "87.2MiB / 1.944GiB", "4.38%", "5.6MB / 3.2MB", "12MB / 45.1MB", "17"]);
  });
  it("docker images", () => {
    expect(of(`
REPOSITORY    TAG         IMAGE ID       CREATED        SIZE
nginx         1.27        a1b2c3d4e5f6   5 weeks ago    192MB
postgres      17-alpine   0f1e2d3c4b5a   2 months ago   278MB
<none>        <none>      998877665544   3 months ago   1.02GB
`)?.rows[2]).toEqual(["<none>", "<none>", "998877665544", "3 months ago", "1.02GB"]);
  });
  it("kubectl get pods, with a restart count that says when", () => {
    expect(things(`
NAME                        READY   STATUS             RESTARTS      AGE
api-7d9c5b6f4-x2x9k         1/1     Running            0             3d4h
worker-6f8d7c9b5-qwert      0/1     CrashLoopBackOff   12 (2m ago)   41m
`)?.[1]).toEqual({ NAME: "worker-6f8d7c9b5-qwert", READY: "0/1", STATUS: "CrashLoopBackOff", RESTARTS: "12 (2m ago)", AGE: "41m" });
  });
  it("kubectl get pods -o wide, where every value under a heading of two words is short", () => {
    expect(of(`
NAME    READY   STATUS    RESTARTS   AGE   IP           NODE     NOMINATED NODE   READINESS GATES
api-1   1/1     Running   0          3d    10.42.0.12   node-a   <none>           <none>
api-2   1/1     Running   1          3d    10.42.1.7    node-b   <none>           <none>
`)?.headers).toEqual(["NAME", "READY", "STATUS", "RESTARTS", "AGE", "IP", "NODE", "NOMINATED NODE", "READINESS GATES"]);
  });
  it("ps aux: numbers at the right, one too long for its column, and a command with spaces", () => {
    const t = of(PS);
    expect(t?.headers).toEqual(["USER", "PID", "%CPU", "%MEM", "VSZ", "RSS", "TTY", "STAT", "START", "TIME", "COMMAND"]);
    expect(t?.rows).toHaveLength(5);
    expect(t?.rows[0]).toEqual(["root", "1", "0.0", "0.0", "169404", "13140", "?", "Ss", "Dec23", "0:04", "/sbin/init splash"]);
    expect(t?.rows[3]).toEqual(["pat", "20417", "12.4", "3.1", "22334455", "512340", "pts/0", "Sl+", "10:02", "1:12", "node --max-old-space-size=4096 server.js --port 3000"]);
  });
  it("ps alone", () => {
    expect(of(`
    PID TTY          TIME CMD
  20417 pts/0    00:00:00 bash
1220533 pts/0    00:00:00 ps
`)).toMatchObject({ headers: ["PID", "TTY", "TIME", "CMD"], rows: [["20417", "pts/0", "00:00:00", "bash"], ["1220533", "pts/0", "00:00:00", "ps"]] });
  });
  it("df -h: “Mounted on” is one heading, whatever the paths are", () => {
    expect(of(DF)).toMatchObject({ headers: ["Filesystem", "Size", "Used", "Avail", "Use%", "Mounted on"] });
    expect(of(DF)?.rows[1]).toEqual(["/dev/nvme0n1p2", "468G", "213G", "232G", "48%", "/"]);
    expect(of(`
Filesystem     1K-blocks     Used Available Use% Mounted on
/dev/vda1      264215100 13840284 250358432   6% /
none                4096        0      4096   0% /sys
`)).toMatchObject({ headers: ["Filesystem", "1K-blocks", "Used", "Available", "Use%", "Mounted on"], rows: [["/dev/vda1", "264215100", "13840284", "250358432", "6%", "/"], ["none", "4096", "0", "4096", "0%", "/sys"]] });
  });
  it("lsblk: one space between headings, and a last column that is mostly empty", () => {
    expect(of(`
NAME        MAJ:MIN RM   SIZE RO TYPE MOUNTPOINTS
nvme0n1     259:0    0 476.9G  0 disk 
├─nvme0n1p1 259:1    0   512M  0 part /boot/efi
└─nvme0n1p2 259:2    0 476.4G  0 part /
`)).toMatchObject({ headers: ["NAME", "MAJ:MIN", "RM", "SIZE", "RO", "TYPE", "MOUNTPOINTS"], rows: [["nvme0n1", "259:0", "0", "476.9G", "0", "disk", ""], ["├─nvme0n1p1", "259:1", "0", "512M", "0", "part", "/boot/efi"], ["└─nvme0n1p2", "259:2", "0", "476.4G", "0", "part", "/"]] });
  });
  it("free -h: a first column with no heading", () => {
    expect(of(`
               total        used        free      shared  buff/cache   available
Mem:            15Gi       4.1Gi       2.2Gi       310Mi       9.4Gi        11Gi
Swap:          2.0Gi          0B       2.0Gi
`)).toMatchObject({ headers: ["Column 1", "total", "used", "free", "shared", "buff/cache", "available"], rows: [["Mem:", "15Gi", "4.1Gi", "2.2Gi", "310Mi", "9.4Gi", "11Gi"], ["Swap:", "2.0Gi", "0B", "2.0Gi", "", "", ""]] });
  });
  it("pip list, with its dashed line", () => {
    expect(of(`
Package            Version
------------------ ---------
certifi            2026.10.5
charset-normalizer 3.4.1
pip                25.3
`)).toMatchObject({ headers: ["Package", "Version"], rows: [["certifi", "2026.10.5"], ["charset-normalizer", "3.4.1"], ["pip", "25.3"]] });
  });
  it("npm outdated", () => {
    expect(of(`
Package     Current   Wanted   Latest  Location                 Depended by
preact      10.29.0  10.29.8  10.29.8  node_modules/preact      shop
typescript    5.9.1    5.9.3    6.0.2  node_modules/typescript  shop
vite        MISSING    7.3.7    8.1.0  -                        shop
`)).toMatchObject({ headers: ["Package", "Current", "Wanted", "Latest", "Location", "Depended by"], rows: [
      ["preact", "10.29.0", "10.29.8", "10.29.8", "node_modules/preact", "shop"], ["typescript", "5.9.1", "5.9.3", "6.0.2", "node_modules/typescript", "shop"], ["vite", "MISSING", "7.3.7", "8.1.0", "-", "shop"]] });
  });
  it("a report with one long line under its headings, without the total under the next one", () => {
    expect(of(`
Name             Stmts   Miss  Cover
------------------------------------
shop/basket.py      42      3    93%
shop/price.py       18      0   100%
------------------------------------
TOTAL               60      3    95%
`)).toMatchObject({ headers: ["Name", "Stmts", "Miss", "Cover"], rows: [["shop/basket.py", "42", "3", "93%"], ["shop/price.py", "18", "0", "100%"]] });
  });
  it("letters that take two columns", () => {
    expect(of(`
NAME        CITY      COUNT
東京タワー  東京      12
cafe\u0301        Łódź      7
パン屋🍞    大阪市    104
`)).toMatchObject({ headers: ["NAME", "CITY", "COUNT"], rows: [["東京タワー", "東京", "12"], ["cafe\u0301", "Łódź", "7"], ["パン屋🍞", "大阪市", "104"]] });
  });
  it("in the middle of other output, and the larger of two", () => {
    const t = of(`
Reading the registry...
NAME     READY   AGE
web      1/1     3d
api      2/2     5h
Everything is up to date.

NAME   TYPE
main   ClusterIP
`);
    expect(t).toMatchObject({ headers: ["NAME", "READY", "AGE"], rows: [["web", "1/1", "3d"], ["api", "2/2", "5h"]], from: 1, to: 3 });
  });
});

describe("ls -l", () => {
  it("gets headings in plain words, and keeps the spaces of a name", () => {
    expect(of(`
total 48
drwxr-xr-x  5 pat staff   160 Dec 24 10:12 apps
-rw-r--r--@ 1 pat staff  4821 Nov  3  2025 my long  name.txt
lrwxrwxrwx  1 pat staff    11 Dec  1 09:00 latest -> release-1.2
`)).toEqual({ kind: "files", from: 1, to: 3, headers: ["Permissions", "Links", "Owner", "Group", "Size", "Changed", "Name"], rows: [
      ["drwxr-xr-x", "5", "pat", "staff", "160", "Dec 24 10:12", "apps"], ["-rw-r--r--@", "1", "pat", "staff", "4821", "Nov 3 2025", "my long  name.txt"], ["lrwxrwxrwx", "1", "pat", "staff", "11", "Dec 1 09:00", "latest -> release-1.2"]] });
  });
  it("reads other ways to write the date and the size", () => {
    expect(of(`
-rw-r--r-- 1 pat users 4.7K 2026-12-24 10:12 a.md
-rw-r--r-- 1 pat users 1.2M 2026-12-23 08:01 b.md
`)?.rows.map((r) => [r[4], r[5], r[6]])).toEqual([["4.7K", "2026-12-24 10:12", "a.md"], ["1.2M", "2026-12-23 08:01", "b.md"]]);
  });
});

describe("a table with rules", () => {
  it("psql, with a bar inside a text", () => {
    expect(of(`
shop=> select * from people;
 id | name        | note
----+-------------+-----------
  1 | Ada Lindt   | a | b
  2 | Tomás Vela  |
(2 rows)
`)).toMatchObject({ headers: ["id", "name", "note"], rows: [["1", "Ada Lindt", "a | b"], ["2", "Tomás Vela", ""]], from: 1, to: 4 });
  });
  it("mysql", () => {
    expect(of(`
+----+-------+--------+
| id | name  | price  |
+----+-------+--------+
|  1 | Bread |   2.50 |
|  2 | Honey |  11.00 |
+----+-------+--------+
2 rows in set (0.00 sec)
`)).toMatchObject({ kind: "ruled", headers: ["id", "name", "price"], rows: [["1", "Bread", "2.50"], ["2", "Honey", "11.00"]] });
  });
  it("Markdown, where the bars do not line up", () => {
    expect(of(`
# Budget

| Item | Cost | Note |
|:--|--:|---|
| Paint | 40 | a \\| b |
| Brushes and rollers | 12.50 | |

That is all.
`)).toMatchObject({ headers: ["Item", "Cost", "Note"], rows: [["Paint", "40", "a | b"], ["Brushes and rollers", "12.50", ""]] });
  });
  it("lines drawn with box characters, and rows of two lines", () => {
    expect(of(`
┌─────────┬──────────┬───────┐
│ (index) │ name     │ count │
├─────────┼──────────┼───────┤
│ 0       │ 'Bread'  │ 12    │
│ 1       │ 'Honey'  │ 3     │
└─────────┴──────────┴───────┘
`)).toMatchObject({ headers: ["(index)", "name", "count"], rows: [["0", "'Bread'", "12"], ["1", "'Honey'", "3"]] });
    expect(of(`
┏━━━━━━━┳━━━━━━━━━━━━┓
┃ Name  ┃ About      ┃
┡━━━━━━━╇━━━━━━━━━━━━┩
│ bread │ baked each │
│       │ morning    │
├───────┼────────────┤
│ honey │ from here  │
└───────┴────────────┘
`)).toMatchObject({ headers: ["Name", "About"], rows: [["bread", "baked each morning"], ["honey", "from here"]] });
  });
  it("a coverage report", () => {
    expect(of(`
 % Coverage report from v8
----------|---------|----------|---------|-------------------
File      | % Stmts | % Branch | % Lines | Uncovered Line #s 
----------|---------|----------|---------|-------------------
All files |   91.66 |    83.33 |   91.66 |                   
 price.ts |     100 |      100 |     100 |                   
 stall.ts |      75 |       50 |      75 | 14-19,31          
----------|---------|----------|---------|-------------------
`)).toMatchObject({ headers: ["File", "% Stmts", "% Branch", "% Lines", "Uncovered Line #s"], rows: [["All files", "91.66", "83.33", "91.66", ""], ["price.ts", "100", "100", "100", ""], ["stall.ts", "75", "50", "75", "14-19,31"]] });
  });
});

describe("CSV and TSV", () => {
  it("CSV with quotes, commas, doubled quotes and a line break inside", () => {
    expect(of(`
name,city,visits
"Vela, Tomás",Lisbon,12
"Ada ""the first""","Bern
(old town)",3
`)).toMatchObject({ kind: "separated", headers: ["name", "city", "visits"], rows: [["Vela, Tomás", "Lisbon", "12"], ['Ada "the first"', "Bern\n(old town)", "3"]] });
  });
  it("TSV of any width, and with no headings", () => {
    expect(of("id\tname\tplace\n1\tA very long name indeed\tX\n2\tB\t\n")).toMatchObject({ headers: ["id", "name", "place"], rows: [["1", "A very long name indeed", "X"], ["2", "B", ""]] });
    expect(of("4.0K\tdocs\n128K\tsrc\n1.2M\tnode_modules\n")).toMatchObject({ headers: ["Column 1", "Column 2"], rows: [["4.0K", "docs"], ["128K", "src"], ["1.2M", "node_modules"]] });
  });
  it("semicolons", () => {
    expect(of("Datum;Betrag;Text\n24.12.2026;12,50;Brot\n23.12.2026;3,00;Kaffee\n")).toMatchObject({ headers: ["Datum", "Betrag", "Text"], rows: [["24.12.2026", "12,50", "Brot"], ["23.12.2026", "3,00", "Kaffee"]] });
  });
  it("does not take a row for the headings when those had scrolled away", () => {
    const rest = "Ada,Bern,3\nTom,Oslo,4\nEve,Rome,5\n";
    expect(of(rest)).toBeNull();
    expect(of(rest, true)).toMatchObject({ headers: ["Column 1", "Column 2", "Column 3"], rows: [["Ada", "Bern", "3"], ["Tom", "Oslo", "4"], ["Eve", "Rome", "5"]] });
  });
});

describe("JSON", () => {
  it("a list, with columns as they first appear and what is inside kept as JSON", () => {
    expect(of(`
[
  { "name": "web", "ports": [80, 443] },
  { "name": "db", "up": true, "note": null }
]
`)).toEqual({ kind: "json", from: 0, to: 3, headers: ["name", "ports", "up", "note"], rows: [["web", "[80,443]", "", ""], ["db", "", "true", ""]] });
  });
  it("one thing on each line, among other lines", () => {
    expect(of('Fetching\n{"id":1,"name":"a"}\n{"id":2,"name":"b"}\nDone')).toMatchObject({ headers: ["id", "name"], rows: [["1", "a"], ["2", "b"]], from: 1, to: 2 });
  });
  it("the one list in an object, and no guess between two", () => {
    expect(of('{\n    "Reservations": [\n        {"Id": "r-1", "Size": 3},\n        {"Id": "r-2", "Size": 4}\n    ],\n    "Next": null\n}')).toMatchObject({ headers: ["Id", "Size"], rows: [["r-1", "3"], ["r-2", "4"]] });
    expect(of('{"a":[{"x":1,"y":2}],"b":[{"x":1,"y":2}]}')).toBeNull();
  });
  it("keeps every digit of a long id", () => {
    expect(of('[{"id":1234567890123456789,"n":"12345678901234567890"},{"id":2,"n":""}]')?.rows).toEqual([["1234567890123456789", "12345678901234567890"], ["2", ""]]);
  });
});

const NOT: Record<string, string> = {
  "log lines": `
2026-12-24 10:00:01  INFO   Starting the server
2026-12-24 10:00:01  INFO   Listening on port 3000
2026-12-24 10:00:09  WARN   Slow answer      took 912 ms
2026-12-24 10:00:12  ERROR  Lost the database
`,
  "log lines with a level first": `
INFO   server     started on port 3000
WARN   database   slow answer, 912 ms
INFO   server     stopped after 14 s
`,
  "Python's log, with a comma in the time": `
2026-12-24 10:00:01,123 root INFO started
2026-12-24 10:00:01,456 root INFO listening
2026-12-24 10:00:02,001 root WARNING slow
`,
  "a compiler": `
src/app.ts:12:5 - error TS2322: Type 'string' is not assignable to type 'number'.

12     count = "3";
       ~~~~~

Found 1 error in src/app.ts:12
`,
  "rustc, with bars": `
error[E0308]: mismatched types
 --> src/main.rs:4:18
  |
4 |     let x: i32 = "a";
  |            ---   ^^^ expected \`i32\`, found \`&str\`
  |            |
  |            expected due to this
`,
  eslint: `
/home/pat/shop/src/basket.js
   3:10  error    'total' is defined but never used  no-unused-vars
  14:1   warning  Unexpected console statement       no-console

✖ 2 problems (1 error, 1 warning)
`,
  "a git log": `
commit 06508657e0a1b2c3d4e5f60718293a4b5c6d7e8f
Author: Pat Doe <pat@example.com>
Date:   Thu Dec 24 10:12:44 2026 +0100

    Dashboard: pin a page, a note, or a task

commit 73fb0300d0a1b2c3d4e5f60718293a4b5c6d7e8f
Author: Pat Doe <pat@example.com>
Date:   Wed Dec 23 18:02:10 2026 +0100

    Portal: messages, tasks, projects
`,
  "git log --graph": `
* 0650865 Dashboard: pin a page
*   73fb030 Merge branch 'portal'
|\\  
| * 56c14c0 Look fixes
|/  
* 3eecdb0 Agents
`,
  "git branch -vv": `
* main        06508657e [origin/main] Dashboard: pin a page
  portal      73fb0300d [origin/portal: ahead 1] Portal: a message
  old-idea    56c14c015 Look, launcher list
`,
  "git status": `
On branch main
Changes not staged for commit:
  (use "git add <file>..." to update what will be committed)
	modified:   src/app.ts
	modified:   src/price.ts
	modified:   src/stall.ts
`,
  "git diff --stat": `
 src/app.ts   | 12 +++++-------
 src/price.ts |  3 +++
 2 files changed, 8 insertions(+), 7 deletions(-)
`,
  "a diff, also of a table": `
diff --git a/README.md b/README.md
index 1111111..2222222 100644
--- a/README.md
+++ b/README.md
@@ -1,6 +1,6 @@
 | Name | Port |
 |------|------|
-| web  | 80   |
+| web  | 8080 |
 | db   | 5432 |
 | mail | 25   |
`,
  prose: `
The market opens at nine, and the first bus arrives at ten.
Bring a bag, some change, and an umbrella if the sky is grey.
If you are late, ask at the gate,  and someone will let you in.
We close at five, or earlier when the bread is gone.
`,
  "names with commas": "Doe, Pat\nLindt, Ada\nVela, Tomás\nKim, Sun\n",
  "notes with long numbers": "# now 26,884,576\n# then 25,944,704\n# before 25,113,008\n",
  "a progress bar": `
Downloading  [=====>              ]  28%   12.1 MB/s
Downloading  [===========>        ]  61%   12.4 MB/s
Downloading  [====================] 100%   12.2 MB/s
`,
  "ls in columns": `
Applications  Documents  Library  Music     Public
Desktop       Downloads  Movies   Pictures  notes.txt
`,
  "ls in columns, in capitals": `
AUTHORS    LICENSE   README   TODO
apps       crates    docs     tools
`,
  "ls with files of every kind": `
CHANGELOG.md  apps       node_modules    pnpm-lock.yaml  target
CLAUDE.md     crates     package.json    scripts         tools
Cargo.toml    docs       packages        sdk             ui
`,
  "a test summary": `
 ✓ test/price.test.ts (4 tests) 12ms
 ✓ test/stall.test.ts (9 tests) 31ms

 Test Files  2 passed (2)
      Tests  13 passed (13)
   Start at  10:12:44
   Duration  1.24s (transform 210ms, setup 0ms, collect 400ms, tests 43ms)
`,
  "jest's summary": `
Test Suites: 1 failed, 3 passed, 4 total
Tests:       2 failed, 41 passed, 43 total
Snapshots:   0 total, 0 written, 0 more
Time:        2.41 s
`,
  "go test": "ok  \tgithub.com/pat/shop/price\t0.012s\nok  \tgithub.com/pat/shop/stall\t0.031s\nFAIL\tgithub.com/pat/shop/basket\t0.044s\n?   \tgithub.com/pat/shop\t[no test files]\n",
  "source code": `
import { a, b } from "./x";
import { c, d } from "./y";
import { e, f } from "./z";

const sizes = [1, 2, 3];
export function total(items, tax, rate) {
  return items.reduce((s, i) => s + i.price, 0);
}
`,
  "a list in code": `
  RED, GREEN, BLUE,
  CYAN, MAGENTA, YELLOW,
  BLACK, WHITE, GREY,
`,
  "Go code with tabs": `package main\n\nimport (\n\t"fmt"\n\t"os"\n\t"strings"\n)\n\ntype Stall struct {\n\tName\tstring\n\tPrice\tint\n\tOpen\tbool\n}\n`,
  "a program's help": `
Usage: shop [options] <command>

Commands:
  build      Build the shop
  serve      Start it here
  test       Run the tests

Options:
  -p, --port <n>   Port to use (default 3000)
  -h, --help       Show this help
`,
  "package.json": `
{
  "name": "shop",
  "private": true,
  "scripts": { "test": "vitest run", "build": "vite build" },
  "files": ["dist", "README.md"]
}
`,
  "a drawing": `
+--------+      +--------+
| Shell  | ---> | Host   |
+--------+      +--------+
`,
  "a build": `
vite v7.3.7 building for production...
✓ 412 modules transformed.
dist/index.html                  0.46 kB │ gzip:  0.30 kB
dist/assets/index-a1b2c3d4.css  21.07 kB │ gzip:  4.61 kB
dist/assets/index-e5f6a7b8.js  188.40 kB │ gzip: 61.02 kB
✓ built in 1.32s
`,
  "cargo test": `
running 3 tests
test basket::adds_up ... ok
test basket::with_tax ... FAILED
test price::rounds ... ok

test result: FAILED. 2 passed; 1 failed; 0 ignored; 0 measured
`,
  "the environment": "HOME=/home/pat\nLANG=en_US.UTF-8\nPATH=/usr/bin:/bin,/opt/bin\nSHELL=/bin/bash\n",
  nothing: "",
};

describe("not a table", () => {
  it.each(Object.entries(NOT))("%s", (_name, text) => { expect(of(text)).toBeNull(); });
});

it("reads 5000 lines of either in well under a blink", () => {
  const log = NOT["log lines"]?.trim().split("\n") ?? [], ps = PS.trim().split("\n"), code = NOT["source code"]?.trim().split("\n") ?? [], ls = NOT["ls in columns"]?.trim().split("\n") ?? [];
  const fill = (from: readonly string[], head: readonly string[] = []) => [...head, ...Array.from({ length: 5000 - head.length }, (_, i) => from[i % from.length] ?? "")];
  readTable(fill(log)); // the first one pays for the engine
  for (const lines of [fill(log), fill(ps.slice(1), ps.slice(0, 1)), fill(code), fill(ls), fill(["{", "[", "a,b,\"", "x\ty"]), fill(["┌──┬──┐", "│ 東 │ b │"])]) {
    const at = performance.now();
    readTable(lines);
    // 30 ms on a person's computer; a shared test machine gets more.
    if (process.env.TIMES) console.log(Math.round(performance.now() - at), "ms", lines[0]);
    expect(performance.now() - at).toBeLessThan(250);
  }
  expect(readTable(fill(ps.slice(1), ps.slice(0, 1)))?.rows).toHaveLength(4999);
});
