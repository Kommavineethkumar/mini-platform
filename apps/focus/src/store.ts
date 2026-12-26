// What the labs keep on this device: one `storage.kv` key each, per workspace. Every call carries the workspace it was meant
// for, so one that lands after a workspace switch is refused by the host instead of touching the other workspace. A change is
// a compare-and-swap, so two Focus windows never overwrite each other. Pure apart from the `cap` it is given.

export interface KvHost { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown> }

const field = (v: unknown, name: string): unknown => (typeof v === "object" && v !== null ? (v as Record<string, unknown>)[name] : undefined);

/** The stored value, or undefined when nothing is stored. */
export async function readKey(host: KvHost, key: string, workspace: string): Promise<unknown> {
  return field(await host.cap("storage.kv", "getGuarded", { key, expectedWorkspace: workspace }), "value") ?? undefined;
}

const slot = (v: unknown) => (v === undefined ? { present: false } : { present: true, value: v });

/**
 * Change the stored value: `change` gets what is stored and answers what should be, `undefined` for nothing stored. The same
 * value back means there is nothing to write. Answers what is stored afterwards; throws when it could not be written.
 */
export async function changeKey(host: KvHost, key: string, workspace: string, change: (stored: unknown) => unknown): Promise<unknown> {
  for (let tries = 0; tries < 5; tries++) {
    const stored = await readKey(host, key, workspace);
    const next = change(stored);
    if (next === stored) return stored;
    const r = await host.cap("storage.kv", "compareExchange", { key, expected: slot(stored), replacement: slot(next), expectedWorkspace: workspace });
    if (field(r, "swapped") === true) return next;
  }
  throw new Error("Focus's saved list kept changing. Try again.");
}

/** What a change may write over: nothing, or a list. One that cannot be read (cut short, or a newer Focus wrote it) stays as it is. */
export function rowsToChange(stored: unknown): unknown[] {
  if (stored === undefined || stored === null) return [];
  if (!Array.isArray(stored)) throw new Error(NOT_READ);
  return stored;
}
export const NOT_READ = "What is kept here could not be read, so nothing was changed. An update of Focus, or a backup, may bring it back.";
