// Every HTML entry the shell serves (the app and each lab page) declares an icon, so a fresh browser does not ask for
// /favicon.ico and log a 404 in the console (found on lab/band; the shell's index.html already had it).
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const shell = join(dirname(fileURLToPath(import.meta.url)), "..");
const pages = ["index.html", ...readdirSync(join(shell, "lab")).map((d) => join("lab", d, "index.html")).filter((f) => existsSync(join(shell, f)))];

it("finds the lab pages", () => { expect(pages.length).toBeGreaterThanOrEqual(6); });

it.each(pages)("%s declares an icon link", (f) => {
  expect(readFileSync(join(shell, f), "utf8")).toMatch(/<link rel="icon" href="data:," \/>/);
});
