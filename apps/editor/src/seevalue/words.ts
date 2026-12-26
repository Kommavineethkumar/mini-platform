// What stands beside a line that shows a value, in words: the last value and how often it ran, or why there is none. It says only what
// is known: which command ended without passing the line, never that the code is not used. Pure.
import type { ValuePlace, ValueRun, ValuesState } from "@mini/sdk/shown-values";
import type { Family } from "./lines";

export interface Note {
  /** The value itself; null when there is none. */
  value: string | null;
  /** Beside it, or in its place. */
  words: string;
  /** For the pointer that rests on it. */
  title: string;
  place: ValuePlace | null;
  run: ValueRun | null;
}
export interface About {
  id: string; path: string; family: Family;
  /** When the file was last saved, if the line is in it on disk (ms). */
  savedAt: number | null;
  /** Whether the folder a command ran in belongs to this workspace. */
  here(run: ValueRun): boolean;
}

const TOOLS: Record<Family, RegExp> = {
  js: /^(?:node|npm|pnpm|yarn|bun|bunx|npx|deno|tsx|ts-node|vitest|jest|mocha|nodemon|next|vite)$/, py: /^(?:python[\d.]*|pytest|uv|poetry|pipenv|flask|uvicorn|gunicorn|tox|hatch)$/, go: /^go$/, rust: /^cargo$/,
  ruby: /^(?:ruby|rake|rspec|bundle|rails|irb)$/, php: /^(?:php|phpunit|composer|artisan)$/, shell: /^(?:ba|z|da|k)?sh$/,
};
const ANY_TOOL = /^(?:make|just|task|docker|docker-compose|foreman|overmind)$/;
/** These read the code, or fetch what it needs. They do not run it. */
const NOT_RUN = /^(?:i|ci|install|add|remove|rm|uninstall|update|upgrade|outdated|audit|view|info|ls|list|why|login|publish|link|init|create|config|cache|version|help|fmt|vet|get|mod|check|clippy|clean|doc|tree|tsc|eslint|prettier|biome|lint|typecheck|format|pip|lock|sync|--version|-v|-V|--help|-h)$/;

/** Whether a command is one that may have run this file. */
export function mayRun(command: string | null, path: string, family: Family): boolean {
  if (!command) return false;
  const name = path.slice(path.lastIndexOf("/") + 1), stem = name.replace(/\.[^.]+$/, "");
  return command.split(/&&|\|\||[;|]/).some((part) => {
    const w = part.trim().split(/\s+/).filter((x) => x && !/^\w+=/.test(x) && !/^(?:sudo|time|env|exec|nohup)$/.test(x)), tool = (w[0] ?? "").replace(/^.*\//, ""), next = w.slice(1).find((x) => x !== "run" && !x.startsWith("--")) ?? w[1] ?? "";
    if (!tool || /^(?:cat|less|bat|vi|vim|nano|code|git|grep|rg|ls|cd|echo|cp|mv|rm|chmod|head|tail|sed|open)$/.test(tool)) return false;
    if (w.some((x) => x === name || x.endsWith(`/${name}`) || (family === "py" && x.split(".").at(-1) === stem && w.includes("-m")))) return true;
    return (TOOLS[family].test(tool) || ANY_TOOL.test(tool)) && !NOT_RUN.test(next) && !(w.length === 1 && family !== "shell" && !/^(?:pytest|vitest|jest|mocha|rake|rspec|make|yarn|next|vite|tox)$/.test(tool));
  });
}
/** Stopped by the person, as a server is. */
const stopped = (exit: number | null): boolean => exit === 130 || exit === 143 || exit === 137;

const short = (c: string): string => (c.length > 60 ? `${c.slice(0, 59)}…` : c);
export const times = (n: number): string => (n === 1 ? "ran once" : `ran ${n.toLocaleString("en-US")} times`);
export const by = (r: ValueRun): string => (r.command === null ? "a command in Terminal" : `“${short(r.command)}”`);

export function noteFor(s: ValuesState, a: About): Note {
  const place = s.places.find((p) => p.id === a.id) ?? null, run = (place && s.runs.find((r) => r.id === place.run)) ?? null;
  const later = a.savedAt === null ? undefined : [...s.runs].sort((x, y) => y.startedAt - x.startedAt).find((r) => r.startedAt >= (a.savedAt ?? 0) && a.here(r)
    && (run ? r.startedAt > run.startedAt && r.command === run.command && r.folder === run.folder : mayRun(r.command, a.path, a.family)));
  if (later && later.endedAt === null) {
    if (!place) return { value: null, words: "not reached yet", title: `${by(later)} is running and has not come to this line yet.${a.family === "js" ? " Code that runs in a browser prints there, not in Terminal." : ""}`, place, run: later };
    return { value: place.last, words: "from the run before", title: `${by(later)} runs again and has not come to this line yet.`, place, run };
  }
  // A site's code runs in the browser: when its server is stopped, that says nothing about the line.
  if (later && !(a.family === "js" && !place && stopped(later.exit))) return { value: null, words: "did not run", title: `${by(later)} ended without coming to this line.${a.family === "js" ? " Code that runs in a browser prints there, not in Terminal." : ""}`, place, run: later };
  if (place && run) return { value: place.last === "" ? "(empty)" : place.last, words: place.n > 1 ? times(place.n) : "", title: `${place.n > 1 ? "The last value" : "The value"} from ${by(run)}. Press to see ${place.n > 1 ? "the ones before it" : "all of it"}.`, place, run };
  if (a.savedAt === null) return { value: null, words: "save the file, then run it", title: "The line is not in the saved file yet, so nothing can run it.", place: null, run: null };
  return { value: null, words: "not run yet", title: "Run your program in Terminal and the value stands here.", place: null, run: null };
}

export const linesWord = (n: number): string => (n === 1 ? "1 line" : `${n.toLocaleString("en-US")} lines`);
