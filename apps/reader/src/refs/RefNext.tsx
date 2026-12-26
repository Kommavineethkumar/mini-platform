// What to do next with one entry of a reference list (next.ts): in its row of the list, and in the card over "[12]" (Labs).
import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { Button, type IconName } from "@mini/kit";
import type { Step } from "./next";
import type { Ref } from "./read";
import type { RefsApi } from "./useRefs";
import "./refs.css";

const SAYS: Record<Step["kind"], { text: string; icon: IconName }> = {
  open: { text: "Open", icon: "book" }, get: { text: "Get this PDF", icon: "download" },
  page: { text: "Open its web page", icon: "globe" }, search: { text: "Search the web for it", icon: "search" },
};

/** `children`: what else its place offers, after these. */
export function RefNext({ api, r, onTaken, children }: { api: RefsApi; r: Ref; onTaken?: () => void; children?: ComponentChildren }) {
  useEffect(() => { api.look(); }, [api.look]);
  const copy = api.copyOf(r);
  return (
    <div class="ref-next">
      {copy && <p class="labs-sub" title={copy.path}>{copy.by === "title" ? "You have a PDF with this title." : "You have this PDF."}</p>}
      <div class="ref-acts">
        {api.steps(r).map((step, i) => (
          <Button key={step.kind} size="sm" kind={i ? "ghost" : undefined} icon={SAYS[step.kind].icon} title={step.kind === "open" ? step.path : step.kind === "search" ? undefined : step.url} onClick={() => { onTaken?.(); api.take(step); }}>{SAYS[step.kind].text}</Button>
        ))}
        {children}
      </div>
    </div>
  );
}
