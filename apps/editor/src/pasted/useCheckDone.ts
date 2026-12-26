// The places a stopped commit's check named (commit/StoppedBox.tsx) are of that commit. Once there is a newer commit, or the folder is
// on another branch, the check has had its answer: "1 of 1: give this number a name" goes from the status bar, and F8 with it.
import { useEffect, useRef } from "preact/hooks";
import type { CommitHost } from "../commit/job";
import type { Places } from "./usePlaces";

export function useCheckDone(on: boolean, host: Pick<CommitHost, "state" | "subscribe">, places: Pick<Places, "source" | "here" | "drop">): void {
  const drop = useRef(places.drop);
  drop.current = places.drop;
  const mine = on && places.source === "the check" ? places.here : null;
  useEffect(() => {
    if (!mine) return;
    const { head, branch } = host.state();
    return host.subscribe(() => { const s = host.state(); if (s.seen === "repo" && (s.head !== head || s.branch !== branch)) drop.current(); });
  }, [mine, host]);
}
