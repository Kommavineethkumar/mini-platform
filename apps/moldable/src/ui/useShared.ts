// The one item this view shows that the whole team can open: Mini then says who else has it open, and keeps its discussion and handing
// it over. Only shared pages and shared views are named, never anything of the person's own.
import { useEffect, useState } from "preact/hooks";
import type { SharedInfo } from "@mini/sdk";
import type { TeamAccess } from "../services";

export interface Discussion { count: number; open(): void }

/** Names `key` while it is on show, and nothing without one. Answers how to open its discussion, once Mini has one to open. */
export function useShared(access: TeamAccess | undefined, key: string | undefined, title = ""): Discussion | undefined {
  const items = access?.items;
  const [looking, setLooking] = useState(true);
  const [info, setInfo] = useState<SharedInfo>();
  useEffect(() => items?.onActive(setLooking), [items]);
  useEffect(() => items?.onInfo(setInfo), [items]);
  const named = looking ? key : undefined;
  useEffect(() => { items?.show(named ? { key: named, title: title.trim() || "Untitled" } : null); }, [items, named, title]);
  useEffect(() => () => items?.show(null), [items]);
  return items && named && info?.available ? { count: info.comments, open: () => items.discuss() } : undefined;
}
