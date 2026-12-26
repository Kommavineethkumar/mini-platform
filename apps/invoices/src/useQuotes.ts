// The view's copy of the quotes, read again when the invoices are: useInvoices.ts hears of every change and raises `version`.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { QuoteState } from "./quote";
import type { QuoteListOut } from "./quoteActions";
import { api, messageOf } from "./shared";

export function useQuotes(query: string, state: QuoteState | null, limit: number, version: number): { list: QuoteListOut | null; error: string; reload: () => void } {
  const [list, setList] = useState<QuoteListOut | null>(null), [error, setError] = useState(""), [tries, setTries] = useState(0), asked = useRef(0);
  useEffect(() => {
    const turn = ++asked.current;
    api.call("invoices.quote.list.v1", { query, limit, ...(state ? { state } : {}) }).then(
      (r) => { if (turn === asked.current) { setList(r); setError(""); } },
      (e: unknown) => { if (turn === asked.current) setError(messageOf(e)); },
    );
    return () => { asked.current++; };
  }, [query, state, limit, version, tries]);
  return { list, error, reload: useCallback(() => setTries((n) => n + 1), []) };
}
