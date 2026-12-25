#!/usr/bin/env node
// Writes the site that is published, dist/: a copy of public/ with each app's version of today on the homepage.
// `firebase deploy` runs it first, and then check.mjs (firebase.json, "predeploy"). `node tools/site-web/scripts/build.mjs`
import { cpSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { homepage } from "./versions.mjs";

const site = join(dirname(fileURLToPath(import.meta.url)), ".."), dist = join(site, "dist");
rmSync(dist, { recursive: true, force: true });
cpSync(join(site, "public"), dist, { recursive: true });
writeFileSync(join(dist, "index.html"), homepage());
console.log("wrote tools/site-web/dist");
