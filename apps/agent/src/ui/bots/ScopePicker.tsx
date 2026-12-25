// What a bot may use: whole app families as before, and now single actions, found by typing.
import { Checkbox, Icon } from "@mini/kit";
import { useState } from "preact/hooks";
import { BOT_LIMITS, isBotScope } from "../../core/bot-limits";
import type { ActionInfo } from "../../core/types";
import { availableBotScopes } from "../bot";
// The picker is drawn by the `bsx-*` rules; the create flow shows it without ever loading Bot Studio, which used to own this import.
import "./bot-studio.css";

const titleOf = (a: ActionInfo) => (typeof (a as { title?: unknown }).title === "string" && (a as { title?: string }).title!.trim()) || a.id;
const own = (a: ActionInfo) => a.id.startsWith("agent.") || (a as { appId?: string }).appId === "dev.mini.agent";

export function ScopePicker({ actions, scopes, onChange }: { actions: readonly ActionInfo[] | undefined; scopes: string[]; onChange: (scopes: string[]) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string[]>([]);
  const offered = (actions ?? []).filter((a) => typeof a?.id === "string" && isBotScope(a.id) && !own(a));
  const ids = new Set(offered.map((a) => a.id));
  // Single actions are listed under their family; everything else the bot has stays a row of its own.
  const families = availableBotScopes(actions, scopes.filter((x) => !ids.has(x)));
  const needle = q.trim().toLowerCase();
  const hit = (...words: (string | undefined)[]) => !needle || words.some((w) => w?.toLowerCase().includes(needle));
  const toggle = (id: string, on: boolean) => {
    const rest = scopes.filter((x) => x !== id);
    onChange(on ? [...rest, id].slice(0, BOT_LIMITS.scopes) : rest);
  };
  const rows = families.map((f) => {
    const prefix = f.id.endsWith(".*") ? f.id.slice(0, -1) : undefined;
    const mine = prefix ? offered.filter((a) => a.id.startsWith(prefix)) : [];
    const found = needle ? mine.filter((a) => hit(a.id, titleOf(a))) : mine;
    return { f, mine, found, show: hit(f.id, f.label, f.sub) || found.length > 0 };
  }).filter((r) => r.show);
  const full = scopes.length >= BOT_LIMITS.scopes;
  return (
    <fieldset class="bs-group">
      <legend class="lbl">Apps it may use</legend>
      <div class="bsx-scope-search">
        <Icon name="search" size={14} />
        <input class="inp" type="search" aria-label="Search apps and actions" value={q} placeholder="Search apps and actions" onInput={(e) => setQ(e.currentTarget.value)} />
        <span class="muted" role="status">{scopes.length ? `${scopes.length} ticked` : "None ticked"}</span>
      </div>
      <div class="bs-scopes">
        {rows.map(({ f, mine, found }) => {
          const all = scopes.includes(f.id) || scopes.includes("*");
          const expanded = open.includes(f.id) || (!!needle && found.length > 0);
          const single = mine.filter((a) => scopes.includes(a.id)).length;
          return (
            <div class="bsx-scope-family" key={f.id}>
              <div class="bsx-scope-head">
                <Checkbox checked={scopes.includes(f.id)} disabled={full && !scopes.includes(f.id)} onChange={(on) => toggle(f.id, on)} label={<span class="bs-scope"><Icon name={f.icon} size={14} />{f.label} <code>{f.id}</code></span>} sub={f.sub} />
                {mine.length > 0 && (
                  <button type="button" class="bsx-more" aria-expanded={expanded} aria-label={`${expanded ? "Hide" : "Show"} ${f.label} actions`} onClick={() => setOpen(open.includes(f.id) ? open.filter((x) => x !== f.id) : [...open, f.id])}>
                    {single && !all ? `${single} of ${mine.length}` : mine.length} action{mine.length === 1 ? "" : "s"}
                  </button>
                )}
              </div>
              {expanded && (
                <div class="bsx-scope-actions" role="group" aria-label={`${f.label} actions`}>
                  {(needle ? found : mine).map((a) => (
                    <Checkbox key={a.id} checked={all || scopes.includes(a.id)} disabled={all || (full && !scopes.includes(a.id))} onChange={(on) => toggle(a.id, on)} label={<span class="bs-scope">{titleOf(a)} <code>{a.id}</code></span>} />
                  ))}
                  {all && <div class="hint">Every {f.label} action is allowed. Untick {f.label} to pick single actions.</div>}
                </div>
              )}
            </div>
          );
        })}
        {!rows.length && <div class="muted">Nothing matches “{q.trim()}”.</div>}
      </div>
      <div class="hint">{scopes.length ? "Only these apps and actions. Mini still asks before anything that sends something out or deletes." : "None ticked: any app the Agent may use. Mini still asks before anything that sends something out or deletes."}</div>
    </fieldset>
  );
}
