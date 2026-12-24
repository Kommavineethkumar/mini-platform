// Files' side of `file.uses` v1 (@mini/sdk/fileUses, docs/design/file-uses.md): ask the apps that answer which of their things
// point at a file, and tell them where a file went. Pure but for the two calls it is handed (host.ts), so the tests run the same
// code against real workers and against ones that fail.
//
// Nothing another app does can hold Files up or show something untrue: every call is time-boxed, every answer is checked at the
// boundary, and an app that fails, is slow or says nonsense shows nothing. Answers live in the view's memory only.
import { FILE_USES_LIMITS, fileMoveBatches, findFileUsesProviders, parseFileMoved, parseFileUses, type FileMove, type FileUse, type FileUseNoun, type FileUsesProvider } from "@mini/sdk/fileUses";

export const ASK_MS = 2_500;
/** A folder that many notes name takes them a while; the host itself ends a call after 30 s. */
export const MOVE_MS = 30_000;
const CATALOG_MS = 30_000;
/** Paths asked about after a job over many files; past these nothing is said, rather than a count that is too low. */
export const MOST_ASKED = 4 * FILE_USES_LIMITS.paths;

export interface AppUses { appId: string; appName: string; uses: FileUse[]; total: number; noun?: FileUseNoun }
/** How many of an app's things something was true of. */
export interface AppCount { appName: string; n: number; noun?: FileUseNoun }

export interface UsesDeps {
  /** The action catalogue: `actions.invoke` op `list`. */
  catalog(): Promise<unknown>;
  /** One call through the dispatcher as Files, never waiting for a person: an `InvokeResponse`. */
  invoke(action: string, input: unknown): Promise<unknown>;
  now?: () => number;
  askMs?: number;
}
export interface UsesClient {
  /** The apps whose things point at one of `paths`, by name; `each` hears every one as it answers. Never rejects. */
  used(paths: readonly string[], each?: (app: AppUses) => void): Promise<AppUses[]>;
  /** Tell every app that these moved, one after another. How many things followed, by app. Never rejects. */
  moved(moves: readonly FileMove[]): Promise<AppCount[]>;
}

const NOTHING = Symbol("nothing");
/** `work`, or nothing once `ms` have gone by or when it fails. A late answer is dropped. */
function timeBox(work: () => Promise<unknown>, ms: number): Promise<unknown> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(NOTHING), ms);
    const end = (value: unknown) => { clearTimeout(timer); resolve(value); };
    Promise.resolve().then(work).then(end, () => end(NOTHING));
  });
}

export function createUsesClient(deps: UsesDeps): UsesClient {
  const now = deps.now ?? Date.now, askMs = deps.askMs ?? ASK_MS;
  let catalog: { at: number; apps: Promise<FileUsesProvider[]> } | undefined;
  /** Apps a rule of the person's made ask them first: asked once, then left alone in this view, so requests do not pile up. */
  const held = new Set<string>();
  /** Moves are told in the order they were made, and a question waits for the moves before it, though not for an app that hangs. */
  let line: Promise<unknown> = Promise.resolve();

  const providers = (): Promise<FileUsesProvider[]> => {
    if (catalog && now() - catalog.at < CATALOG_MS) return catalog.apps;
    const apps = timeBox(deps.catalog, askMs).then((got) => {
      if (got === NOTHING) catalog = undefined;
      return findFileUsesProviders(got);
    });
    catalog = { at: now(), apps };
    return apps;
  };
  const call = async (app: FileUsesProvider, action: string, input: unknown, ms: number): Promise<unknown> => {
    if (held.has(app.appId)) return undefined;
    const got = await timeBox(() => deps.invoke(action, input), ms);
    const reply = got !== NOTHING && typeof got === "object" && got !== null ? got as { status?: unknown; output?: unknown } : undefined;
    if (reply?.status === "pending") held.add(app.appId);
    return reply?.status === "ok" ? reply.output : undefined;
  };

  const usedIn = async (app: FileUsesProvider, paths: readonly string[]): Promise<AppUses | undefined> => {
    const calls: string[][] = [];
    for (let i = 0; i < paths.length; i += FILE_USES_LIMITS.paths) calls.push(paths.slice(i, i + FILE_USES_LIMITS.paths));
    const answers = await Promise.all(calls.map(async (asked) => parseFileUses(await call(app, app.used, { paths: asked }, askMs), asked)));
    const uses = answers.flatMap((a) => a?.uses ?? []), noun = answers.find((a) => a?.noun)?.noun;
    if (!uses.length) return undefined;
    // One thing may point at files of two calls: then only the rows can tell how many there are.
    const total = answers.length === 1 ? answers[0]?.total ?? 0 : new Set(uses.map((u) => u.id)).size;
    return { appId: app.appId, appName: app.appName, uses, total, ...(noun ? { noun } : {}) };
  };

  return {
    async used(paths, each) {
      await timeBox(() => line, askMs);
      if (!paths.length || paths.length > MOST_ASKED) return [];
      const all = await Promise.all((await providers()).map(async (app) => {
        const got = await usedIn(app, paths);
        if (got) each?.(got);
        return got ?? [];
      }));
      return all.flat();
    },
    moved(moves) {
      const calls = fileMoveBatches(moves);
      if (!calls.length) return Promise.resolve([]);
      const told = line.then(async () => {
        const all = await Promise.all((await providers()).map(async (app): Promise<AppCount | []> => {
          const { moved } = app;
          if (!moved) return [];
          let n = 0, noun: FileUseNoun | undefined;
          for (const batch of calls) {
            const got = parseFileMoved(await call(app, moved, { moves: batch }, MOVE_MS));
            // Two calls may have changed the same thing: the larger count is sure, their sum is not.
            if (got) { n = Math.max(n, got.changed); noun ??= got.noun; }
          }
          return n ? { appName: app.appName, n, ...(noun ? { noun } : {}) } : [];
        }));
        return all.flat();
      });
      line = told.catch(() => undefined);
      return told.catch(() => []);
    },
  };
}
