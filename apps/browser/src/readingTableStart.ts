// "Compare in a reading table" for the pages of a collection (@mini/sdk/readingTable): their addresses and titles become the rows of a
// table in Notes, on the person's press. A collection never holds a page of a private tab (collectCard.ts), and each address goes
// without what can carry a session. Notes is asked, with nothing of a page, only whether it makes such tables.
import { useEffect, useState } from "preact/hooks";
import { readingTablesOn, startReadingTable, type TableHost } from "@mini/sdk/readingTable";
import { cardPages, type CollectionCard } from "./core/collections";
import { mini } from "./mini";

const host = mini as unknown as TableHost;

/** Whether to offer it, asked as the collection opens. */
export function useReadingTables(wanted: boolean): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void readingTablesOn(host).then((yes) => { if (live) setOn(yes); });
    return () => { live = false; };
  }, [wanted]);
  return wanted && on;
}

export function compareCards(cards: readonly CollectionCard[]): boolean {
  return startReadingTable(host, cardPages(cards).map((url) => { const title = cards.find((c) => c.url === url)?.title; return { kind: "page" as const, url, ...(title ? { title } : {}) }; }));
}
