// @vitest-environment happy-dom
// The package a made app is installed, shared and published as: small, and read by every Mini there is, also when an older one made it.
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { makeReady } from "../src/core/ready/index";
import { indexZip, unzipStored, zipFiles } from "../src/core/zip";

const te = new TextEncoder();
const FILES = { "manifest.json": JSON.stringify({ name: "Café · ₹" }), "ui/index.html": `<!doctype html>${"<p>the same line</p>".repeat(500)}`, "worker.js": "", "a.txt": "ab" };
/** As Builder packed an app before it packed them small. */
const stored = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, te.encode(text)])), { level: 0 });
/** What Builder reads a package with that came from a teammate, on this version and on the ones before. */
const read = async (bytes: Uint8Array) => Object.fromEntries(await Promise.all(Array.from(indexZip(bytes), async ([path, entry]) => [path, await entry.text()])));

describe("a package", () => {
  it("is deflated where that is smaller, says so to who reads it, and has every file as it was", async () => {
    const zip = zipFiles(FILES), view = new DataView(zip.buffer), at = (path: string) => new TextDecoder("latin1").decode(zip).indexOf(path) - 30;
    expect(zip.length).toBeLessThan(1000);
    expect([at("ui/index.html"), at("a.txt")].map((o) => view.getUint16(o + 8, true))).toEqual([8, 0]);
    expect(await read(zip)).toEqual(FILES);
    expect(unzipStored(zip)).toEqual(FILES);
    expect(zipFiles(FILES)).toEqual(zip);
  });
  it("made before that is still read", async () => {
    expect(await read(stored(FILES))).toEqual(FILES);
    expect(unzipStored(stored(FILES))).toEqual(FILES);
  });
  it("that was changed on its way is not used", async () => {
    const zip = zipFiles({ "a.txt": "abc" });
    zip[35] ^= 1;
    expect(() => unzipStored(zip)).toThrow("a.txt fails its checksum");
    await expect(read(zip)).rejects.toThrow("a.txt fails its checksum");
  });
  it("of an app that keeps records with a team is under half of what is in it, and leaves room for more", async () => {
    const { html, header } = await makeReady("desk");
    const draft = { ...withApp({ ...draftOf("focus"), id: "local.desk", name: header.name }, { html, header, turns: [], head: -1, snapshots: {} }), teamKey: "k3y9" };
    const zip = installPackage(draft), files = unzipStored(zip), size = Object.values(files).reduce((n, text) => n + te.encode(text).length, 0);
    expect(zip.length).toBeLessThan(size * 0.45);
    expect(await read(zip)).toEqual(files);
    // What a copy of it is made from.
    expect(JSON.parse(files["builder-source.json"] ?? "{}")).toBeTruthy();
    expect(files["builder-source.json"]?.length).toBeGreaterThan(10_000);
  });
});
