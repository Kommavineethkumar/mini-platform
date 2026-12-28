// What one app made in Builder may read or change in another, and choosing it: on "Shared between apps", and on each app's own page in
// the Library (crates/mini-host/src/made_access.rs). The names are the other app's own, as they are now.
import { Button, Segmented, ago } from "@mini/kit";
import { useState } from "preact/hooks";
import { explain, req } from "../../api/client";
import { useLoad } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { AppIcon } from "../common/ui";
import "./shared.css";

export type Can = "off" | "look" | "change";
export interface KindRow {
  kind: string; title: string;
  /** The other app has it now. */
  here: boolean;
  can: Can;
  /** It may ask to change it: nobody has answered yet. */
  asks: boolean;
  /** What the app wants of it. */
  look: boolean; change: boolean;
  lookedAt: number | null; changedAt: number | null;
}
export interface AppPair { app: string; appName: string; other: string; otherName: string; on: boolean; team: boolean; state: "here" | "off" | "missing"; kinds: KindRow[] }

export const usePairs = (app?: string) => useLoad(() => req<{ pairs: AppPair[] }>("GET", `/api/v1/app-access${app ? `?app=${encodeURIComponent(app)}` : ""}`), [app]);

/** A time inside a sentence: "just now", "yesterday", "5 min ago". */
const since = (at: number): string => { const t = ago(at); return /^(Just now|Yesterday)$/.test(t) ? t.toLowerCase() : t; };
/** What stands under the name: what the choice means where it could be misread, then when it was last used. */
export const kindSays = (k: KindRow, other: string): string => {
  if (!k.here) return `${other} does not have this any more`;
  const rule = k.can === "look" && k.change ? (k.asks ? "Asks before it changes them" : "May not change them") : "";
  const used = k.can === "off" ? "" : k.changedAt && k.changedAt >= (k.lookedAt ?? 0) ? `Changed ${since(k.changedAt)}` : k.lookedAt ? `Looked ${since(k.lookedAt)}` : "Not used yet";
  return [rule, used].filter(Boolean).join(". ");
};
/** Why nothing comes across now, or who else may see it. */
export const pairSays = (p: AppPair): string => {
  if (p.state === "missing") return `${p.otherName} is not in your Mini, so ${p.appName} shows nothing from it. Your choices are kept for when it is back.`;
  if (p.state === "off") return `${p.otherName} is turned off, so ${p.appName} shows nothing from it.`;
  return p.team && p.kinds.some((k) => k.here && k.can !== "off") ? `${p.appName} has lists your team can see. What it saves there from ${p.otherName}, they see too.` : "";
};
const CHOICES: { value: Can; label: string }[] = [{ value: "off", label: "Off" }, { value: "look", label: "Look" }, { value: "change", label: "Look and change" }];
const DONE: Record<Can, (p: AppPair, k: KindRow) => string> = {
  off: (p, k) => `${p.appName} no longer uses “${k.title}”`,
  look: (p, k) => `${p.appName} can look at “${k.title}”`,
  change: (p, k) => `${p.appName} can look at and change “${k.title}”`,
};

export function Pairs({ pairs, props, reload }: { pairs: readonly AppPair[]; props: Pick<PageProps, "toast" | "navigate">; reload: () => unknown }) {
  // The choice shows at once, and goes back if it did not hold.
  const [picked, setPicked] = useState<Record<string, Can>>({});
  const choose = async (p: AppPair, k: KindRow, can: Can) => {
    const at = `${p.app} ${p.other} ${k.kind}`;
    if (picked[at] || (can === k.can && !(can === "look" && k.asks))) return;
    setPicked((all) => ({ ...all, [at]: can }));
    try {
      await req("POST", "/api/v1/app-access", { app: p.app, other: p.other, kind: k.kind, can });
      props.toast(DONE[can](p, k), undefined, "quiet");
    } catch (e) { props.toast(explain(e), undefined, "error"); } finally { await reload(); setPicked(({ [at]: _, ...rest }) => rest); }
  };
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul class="shd-list" role="list">
      {pairs.map((p) => {
        const says = pairSays(p);
        return (
          <li key={`${p.app} ${p.other}`} class="shd-card" data-state={p.state}>
            <div class="shd-pair">
              <AppIcon appId={p.app} name={p.appName} size={32} />
              <div><h3>{p.appName}</h3><p>uses {p.otherName}</p></div>
              {p.state === "off" && <Button size="sm" label={`Turn on ${p.otherName} in the Library`} onClick={() => props.navigate("library", { appId: p.other })}>Turn it on</Button>}
            </div>
            {says && <p class="shd-says">{says}</p>}
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul role="list" class="shd-kinds" aria-label={`What ${p.appName} may use in ${p.otherName}`}>
              {p.kinds.map((k) => {
                const can = picked[`${p.app} ${p.other} ${k.kind}`] ?? k.can;
                return (
                  <li key={k.kind}>
                    <div class="shd-kind"><b>{k.title}</b>{p.state === "here" && <span>{kindSays({ ...k, can }, p.otherName)}</span>}</div>
                    {p.state === "here" && k.here && <Segmented kind="choice" label={`${k.title} in ${p.otherName}, for ${p.appName}`} value={can}
                      items={CHOICES.filter((c) => k.change || c.value !== "change")} onChange={(v) => void choose(p, k, v)} />}
                  </li>
                );
              })}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
