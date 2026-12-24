// A real program as names/ is given it (engine.ts `exact`), over a project in a folder of its own.
import { readFileSync } from "node:fs";
import { javascript } from "@codemirror/lang-javascript";
import type { EditorView } from "@codemirror/view";
import type { Exact } from "../../src/code/engine";
import { languageId, SERVERS, serverFor } from "../../src/code/servers";
import { type Across, acrossBy } from "../../src/names/across";
import { type Scopes, scopesOf } from "../../src/names/jsScope";
import { type Report, tryOut } from "../../src/names/trial";
import { applyEdits } from "../../src/replace/model";
import { placeOf, type Project, projectWith, type Running, startClient, until } from "./program";

const parser = javascript({ typescript: true, jsx: true }).language.parser;
export const scopesIn = async (_: string, text: string): Promise<Scopes> => scopesOf(text, parser.parse(text));
export interface Real { x: Exact; project: Project; program: Running; read(path: string): Promise<string | null>; at(needle: string, by?: number, path?: string): { line: number; col: number }; end(): Promise<void> }
export async function realProgram(id: string, command: string, file: string, files: Record<string, string>, front: string): Promise<Real> {
  const project = projectWith(files), server = SERVERS.find((s) => s.id === id), { client, program } = startClient(id, command, file, project.root), text = files[front] ?? "";
  if (!server) throw new Error(id);
  const x: Exact = { client, path: front, view: null as unknown as EditorView, program: command, server: id, lang: (p) => (serverFor(p) === server ? languageId(server, p) : null), owns: (p) => p === front, hold: () => () => {} };
  client.open(front, languageId(server, front), text.replaceAll("\r\n", "\n"));
  await until(() => client.status.phase === "ready", 60_000, "the program");
  const real: Real = {
    x, project, program, at: (needle, by = 0, path = front) => placeOf(files[path]?.replaceAll("\r\n", "\n") ?? "", needle, by),
    read: async (p) => { try { return readFileSync(`${project.root}/${p}`, "utf8"); } catch { return null; } },
    end: async () => { await client.dispose(); program.kill(); project.remove(); },
  };
  return real;
}
/** The files as they would be, by path. */
export const made = (r: Real, a: Across, next: string): Record<string, string> => Object.fromEntries(a.files.map((f) => [f.path, applyEdits(readFileSync(`${r.project.root}/${f.path}`, "utf8"), f.matches, next)]));
export const across = (r: Real, needle: string, name: string, next: string): Promise<Across> => acrossBy(r.x, r.at(needle), name, next, r.read, scopesIn);
/** Tried out in the program, with the file in front the only one that is open in a tab. */
export async function tried(r: Real, a: Across, old: string, next: string, leave: (path: string, line: number) => boolean = () => false): Promise<Report | null> {
  const files = a.files.map((f) => ({ ...f, matches: f.matches.filter((m) => !leave(f.path, m.line)) })).filter((f) => f.matches.length), front = await r.read(r.x.path);
  return tryOut(r.x, files, { old, next }, files.reduce((n, f) => n + f.matches.length, 0) === a.files.reduce((n, f) => n + f.matches.length, 0), (p) => (p === r.x.path ? front?.replaceAll("\r\n", "\n") : undefined), new AbortController().signal);
}
export const spots = (list: { path: string; line: number }[]): string[] => list.map((f) => `${f.path}:${f.line}`);
