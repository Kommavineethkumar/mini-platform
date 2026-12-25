import { wordsIn } from "./memory/text";
import type { Run } from "./types";

type Contact = { id: string; name: string };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function candidates(output: unknown): Contact[] {
  // Some providers render a directory entry as "Full Name: id abc, phone …".
  if (typeof output === "string") {
    return Array.from(output.matchAll(/(?:^|[:;.\n])\s*([^:;,.\n]{1,120}):\s*id\s+([\w-]+)/giu),
      m => ({ name: m[1].trim(), id: m[2] }));
  }
  const rows = record(output) ? output.contacts ?? output.matches ?? output.results ?? output.items : output;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap(row => {
    if (!record(row)) return [];
    const id = row.id ?? row.contactId;
    const name = row.name ?? row.displayName;
    return typeof id === "string" || typeof id === "number" ? [{ id: String(id), name: typeof name === "string" ? name.trim() : "" }] : [];
  });
}

const words = (s: string) => ` ${wordsIn(s.normalize("NFC").toLowerCase()).join(" ")} `;

/** Check the run's recorded lookups, including on resume. A narrower query from the model is not a user choice. */
export function ambiguousContact(run: Run, action: string, input: unknown): boolean {
  if (!/^contacts?\.(?:update|edit|delete|remove|patch)\./.test(action) || !record(input)) return false;
  const target = String(input.id ?? input.contactId ?? "");
  let answer = "";
  let ambiguous = false;
  let knownTarget = false;
  for (let i = run.steps.length - 1; i >= 0; i--) {
    const step = run.steps[i];
    if (step.status !== "ok") continue;
    if (step.virtual === "ask" && !answer) answer = step.summary ?? "";
    if (!/^contacts?\.(?:lookup|search|find)\./.test(step.action ?? "")) continue;
    const rows = candidates(step.output);
    const includesTarget = rows.some(r => r.id === target);
    knownTarget ||= includesTarget;
    if (new Set(rows.map(r => r.id)).size < 2) continue;
    ambiguous = true;
    if (!includesTarget) continue;
    const request = words(answer || run.prompt);
    const byId = rows.filter(r => request.includes(words(`id ${r.id}`)));
    if (byId.length === 1 && byId[0].id === target) continue;
    const selected = rows.find(r => r.id === target);
    if (!selected?.name || !request.includes(words(selected.name))) return true;
    // "Sam" alone cannot distinguish a contact saved as Sam from one saved as Sam Lee.
    if (rows.some(r => r.id !== target && r.name && (words(r.name).includes(words(selected.name)) || request.includes(words(r.name))))) return true;
  }
  return ambiguous && !knownTarget;
}
