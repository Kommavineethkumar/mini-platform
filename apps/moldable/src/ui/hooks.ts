import { useEffect, useRef, useState } from "preact/hooks";

export interface Signal { aborted: boolean }

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Hands out abort signals; every one still handed out is aborted when the component unmounts. */
export function useSignals(): () => Signal {
  const all = useRef<Signal[]>([]);
  useEffect(() => () => { for (const s of all.current) s.aborted = true; }, []);
  return () => { const s = { aborted: false }; all.current.push(s); return s; };
}
