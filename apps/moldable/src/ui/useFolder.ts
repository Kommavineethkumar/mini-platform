// The workspace folder taken back (accessTaken.ts), followed by a view: the record standing now, and how many times the folder
// came back, so a view keyed on it reads the folder again. It only follows the gate; it asks nothing.
import { useEffect, useState } from "preact/hooks";
import type { Taken } from "../accessTaken";
import type { Services } from "../services";

export function useFolder(services: Services): { taken: Taken | null; opened: number } {
  const gate = services.folder?.gate;
  const [, bump] = useState(0);
  useEffect(() => gate?.subscribe(() => bump((n) => n + 1)), [gate]);
  return { taken: gate?.taken ?? null, opened: gate?.opened ?? 0 };
}
