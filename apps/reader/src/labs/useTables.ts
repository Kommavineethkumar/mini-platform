// Copy a table as cells (Labs, `labsCopyTable`): the table whose cells are being looked at, and how one is opened from the
// pages, the reading view or the list. Finding tables (tableReader.ts, tables.ts) is fetched when one is first asked for.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Block } from "../reading/model";
import type { TableBox } from "./tables";
import type { LabDeps } from "./useReaderLabs";

export interface ShownTable { page: number; nth: number; rows: string[][]; header: boolean; unsure: boolean;
  /** Where it and its cells stand, for one found on its page. */
  box?: TableBox; spots?: (TableBox | null)[][] }
export type TableBlock = Extract<Block, { type: "table" }>;
export interface TablesApi {
  shown: ShownTable | null;
  show(t: ShownTable): void;
  /** Open the table the reading view shows as this block: as it stands on its page, or, where it is not found there, as shown. */
  showBlock(b: TableBlock): void;
  close(): void;
}

const plain = (b: TableBlock): string[][] => {
  const rows = b.rows.map((r) => r.map((c) => c.spans.map((s) => s.t).join("").replace(/\s+/g, " ").trim())), most = Math.max(...rows.map((r) => r.length));
  return rows.map((r) => [...r, ...Array.from({ length: most - r.length }, () => "")]);
};

export function useTables(deps: { current: LabDeps }, on: boolean, generation: number): TablesApi {
  const [shown, setShown] = useState<(ShownTable & { generation: number }) | null>(null);
  const live = useRef({ on, generation });
  live.current = { on, generation };
  const show = useCallback((t: ShownTable) => setShown({ ...t, generation: live.current.generation }), []);
  const close = useCallback(() => setShown(null), []);
  useEffect(() => { if (!on) setShown(null); }, [on, generation]);
  const showBlock = useCallback((b: TableBlock) => {
    const { doc } = deps.current.session, asked = live.current.generation, rows = plain(b);
    const open = (t: ShownTable) => { if (live.current.on && live.current.generation === asked) show(t); };
    const asShown = { page: b.page, nth: 1, rows, header: !!b.rows[0]?.every((c) => c.header), unsure: true };
    if (!doc) { open(asShown); return; }
    void (async () => {
      const [{ readTables }, { tableLike }] = await Promise.all([import("./tableReader"), import("./tables")]);
      open(tableLike(rows, await readTables(doc, b.page)) ?? asShown);
    })().catch(() => open(asShown));
  }, [show]);
  const now = on && shown?.generation === generation ? shown : null;
  return useMemo(() => ({ shown: now, show, showBlock, close }), [now, show, showBlock, close]);
}
