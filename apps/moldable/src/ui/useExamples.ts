import { useEffect, useState } from "preact/hooks";
import type { ExampleRow } from "../core/examples";
import type { Session } from "../core/session";

/** The session's examples, kept current as they are defined and run. */
export function useExamples(session: Session): ExampleRow[] {
  const [rows, setRows] = useState(() => session.examples.list());
  useEffect(() => {
    const sync = () => setRows(session.examples.list());
    sync();
    return session.examples.onChange(sync);
  }, [session]);
  return rows;
}
