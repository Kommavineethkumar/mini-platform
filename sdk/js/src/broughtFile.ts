// A file the person brought into Mini and chose this app for ("Bring something in", CONTRACT § 5 `file.bring`). The shell
// hands the file itself to the app's open view, which then does what its own import does with a chosen file: it shows what
// it found and asks before anything is saved. The hand-off may arrive more than once for one press (the shell asks again
// until the view answers), so each `id` is taken once.
//
//   useEffect(() => onBroughtFile(mini, (file) => { void readChosen(file); }), []);

export const BRING_FILE = "file.bring";
export interface BroughtAnswer {
  taken: boolean;
  /** Not taken: why, in words for the person. */
  why?: string;
  /** Not taken yet: the view is still getting ready, and the shell asks again. */
  later?: true;
}

/**
 * Answers `file.bring {id, file}`: `take` gets the file. It gives back `false` when the view cannot take one yet (its data is
 * still being read), or a sentence saying why it cannot take one at all.
 */
export function broughtFile(take: (file: File) => unknown): (input: unknown) => BroughtAnswer {
  const seen: string[] = [];
  return (input) => {
    const { id, file } = (input ?? {}) as { id?: unknown; file?: unknown };
    // A Blob from another window's realm is not this realm's `File`, so it is known by what it can do.
    const f = file as Partial<File> | null | undefined;
    if (!f || typeof f !== "object" || typeof f.name !== "string" || typeof f.size !== "number" || typeof f.arrayBuffer !== "function") return { taken: false, why: "No file came with it." };
    if (typeof id === "string" && seen.includes(id)) return { taken: true };
    const why = take(f as File);
    if (why === false) return { taken: false, later: true };
    if (typeof why === "string") return { taken: false, why };
    if (typeof id === "string") { seen.push(id); if (seen.length > 8) seen.shift(); }
    return { taken: true };
  };
}

/** Take files the person brings in, for as long as a view is up. Gives back the way to stop. Outside Mini it does nothing. */
export function onBroughtFile(m: { handle?: (name: string, fn: (input: unknown) => unknown) => () => void }, take: (file: File) => unknown): () => void {
  try { return m.handle?.(BRING_FILE, broughtFile(take)) ?? (() => {}); } catch { return () => {}; }
}
