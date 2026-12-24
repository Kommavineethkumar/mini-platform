// The line that says an engine needs an update while there is still time (../engines/age.ts). Closed, it stays closed for that version
// until the last week.
import { Banner } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { KV } from "../core/types";
import { ageNotice } from "../engines/age";
import { engineById } from "../engines/registry";
import { mini } from "../mini";

const KEEP = 8;

export function EngineAgeNote({ engineId }: { /** The engine the shown page runs in. */ engineId?: string }) {
  // Nothing is said before what was closed is known.
  const [closed, setClosed] = useState<string[] | null>(null);
  useEffect(() => {
    let here = true;
    const got = (v: unknown) => { if (here) setClosed(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []); };
    mini.kv.get<unknown>(KV.engineAgeClosed).then(got, () => got([]));
    return () => { here = false; };
  }, []);
  const notice = closed && engineId ? ageNotice(engineById(engineId), Date.now(), closed) : undefined;
  if (!notice) return null;
  const close = () => {
    const next = [...(closed ?? []).filter((k) => k !== notice.key), notice.key].slice(-KEEP);
    setClosed(next);
    void mini.kv.set(KV.engineAgeClosed, next).catch(() => { /* it is said again next time */ });
  };
  return <Banner class="br-note" layout="bleed" tone="warn" role="note" onDismiss={close}>{notice.text}</Banner>;
}
