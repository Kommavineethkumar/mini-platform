// The view's copy of the list. The worker keeps the records; this reads them again whenever something else may have changed them.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { codes, explain } from "./api";
import type { CodeRow } from "./core";

/** One change can write several records: they are read once. */
const GATHER_MS = 60;
interface Loaded { rows: CodeRow[] | null; error: string }

export function useCodes(): Loaded & { reload: () => Promise<void> } {
  const [state, setState] = useState<Loaded>({ rows: null, error: "" }), asked = useRef(0);
  const reload = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const { codes: rows } = await codes.call("qrcodes.list.v1", {});
      if (turn === asked.current) setState({ rows, error: "" });
    } catch (e) { if (turn === asked.current) setState((s) => ({ ...s, error: explain(e) })); }
  }, []);
  useEffect(() => {
    void reload();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void reload(), GATHER_MS); };
    const offs = [
      mini.on("storage.changed", (e) => {
        const change = e as { appId?: string; workspace?: string; key?: string };
        if (change.appId === mini.app.id && change.workspace === mini.context.workspace && change.key?.startsWith("code:")) soon();
      }),
      mini.on("events.lagged", soon),
      mini.on("context", () => { asked.current++; setState({ rows: null, error: "" }); soon(); }),
      mini.on("visibility", (visible) => { if (visible) soon(); }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [reload]);
  return { ...state, reload };
}
