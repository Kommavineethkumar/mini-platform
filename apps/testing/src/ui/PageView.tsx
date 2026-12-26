// A page check from the Browser, as a row of a collection: what is typed in its blanks, how it went step by step, and what it
// hands to the next request. The steps are looked at and changed in the Browser, which owns them.
import { Banner, Button, Field, Icon, IconButton, MenuItem, MenuSep } from "@mini/kit";
import { sayMs } from "../core/checks";
import { type PageStep, sayPage } from "../core/pages";
import { type Outcome, list } from "../core/run";
import { secretName } from "../core/secrets";
import type { Blank, PageRef, Req } from "../core/types";
import type { Tests } from "../model";
import { Mark, More, useCame, Waiting } from "./parts";
import { RowBar } from "./Rows";

export function PageView({ m, req, page, outcome, narrow }: { m: Tests; req: Req; page: PageRef; outcome?: Outcome; narrow: boolean }) {
  const sending = m.state.sending[req.id], live = m.state.pages?.find((p) => p.id === page.check), gone = !!m.state.pages?.length && !live;
  const came = useCame(sending !== undefined, outcome?.page && outcome, outcome?.page ? headOf(outcome.state === "passed", outcome.page.steps) : "");
  const set = (name: string, value: string) => m.change(req.id, (r) => (r.page ? { ...r, page: { ...r.page, blanks: r.page.blanks.map((b) => (b.name === name ? { ...b, value } : b)) } } : r));
  return (
    <>
      <header class="ts-head">
        <input class="ts-title" value={req.name} placeholder="Page check" aria-label="Name" spellcheck={false} onInput={(e) => m.change(req.id, (r) => ({ ...r, name: e.currentTarget.value.slice(0, 120) }))} onKeyDown={(e) => { if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) e.currentTarget.blur(); }} />
        <More label="More for this page check">{(close) => <>
          <MenuItem icon="globe" onClick={() => { close(); m.host.show("browser"); }}>Open the Browser</MenuItem>
          <MenuItem icon="copy" onClick={() => { close(); m.duplicate(req.id); }}>Duplicate</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" danger onClick={() => { close(); m.remove(req.id); }}>Take out of this collection</MenuItem>
        </>}</More>
        <p class="sr-only" role="status">{came}</p>
      </header>
      <RowBar m={m} />
      <section class="ts-ask" aria-label="Page check">
        <form class="ts-line" onSubmit={(e) => { e.preventDefault(); if (!sending) void m.send(req.id); }}>
          <span class="ts-page-what"><Icon name="globe" size={16} /><span class="ell" title={sayPage(page)}>{sayPage(page)}</span>{!narrow && <span class="muted">Recorded in the Browser</span>}</span>
          {sending ? <Button onClick={() => m.cancel(req.id)}>Cancel</Button> : <Button kind="primary" type="submit" icon="play">Run</Button>}
        </form>
        {sending !== undefined && <p class="ts-wait" role="status"><Waiting from={sending} what="Running in the Browser" /></p>}
        {gone && !sending && <Banner tone="warn" title="Not in the Browser any more.">Someone deleted this page check there. Take it out of this collection, or record it again.</Banner>}
        {page.blanks.length > 0 && (
          <fieldset class="ts-panel ts-blanks" aria-label="What it types">
            {page.blanks.map((b) => <Field key={b.name} label={b.name.replace(/_/g, " ")} value={b.value} placeholder={m.look(b.name) ? `{{${b.name}}}` : b.has ? "As recorded" : ""} hint={hintFor(m, b, live?.blanks.find((x) => x.name === b.name)?.preset)} onInput={(v) => set(b.name, v)} />)}
          </fieldset>
        )}
        {outcome?.state === "blocked" && !sending && <Banner tone="warn" title="Not run.">{outcome.error?.text ?? `${list(outcome.missing ?? [])} ${(outcome.missing?.length ?? 0) === 1 ? "has" : "have"} no value yet. Type one here, or keep one from an answer under that name.`}</Banner>}
      </section>
      <div class="ts-below" data-sending={sending !== undefined ? "" : undefined}>
        {outcome?.state === "notrun" && !sending ? <NotRun m={m} why={outcome.why ?? ""} /> : outcome?.page ? <PageResult m={m} outcome={outcome} said={outcome.page.said} steps={outcome.page.steps} />
          : <section class="ts-sheet ts-idle" aria-label="Result"><p>Press Run. The Browser opens the page in a tab of its own, does the steps, and what happened is shown here.</p></section>}
      </div>
    </>
  );
}

/** Where the text of a blank comes from when nothing is typed for it. */
function hintFor(m: Tests, b: Blank, preset?: string): string {
  if (b.value) return "";
  const v = m.look(b.name);
  if (v) return secretName(b.name) ? `Uses {{${b.name}}}` : `Uses {{${b.name}}}, now ${v.slice(0, 60)}`;
  return b.has ? `Types what was recorded${preset ? `: ${preset.slice(0, 60)}` : ""}` : "Needs a value. A kept value of this name fills it by itself";
}

function NotRun({ m, why }: { m: Tests; why: string }) {
  const off = /switched off/.test(why);
  return (
    <section class="ts-sheet" aria-label="Result">
      <div class="ts-stop" role="alert">
        <Mark tone="skip" size={28} />
        <h2>Not run</h2>
        <p>{why.charAt(0).toUpperCase() + why.slice(1)}. {off ? "Turn on Page checks in Labs, then run it again." : "Nothing on the page was done."}</p>
        <Button icon={off ? "gear" : "globe"} onClick={() => m.host.show(off ? "labs" : "browser")}>{off ? "Open Labs" : "Open the Browser"}</Button>
      </div>
    </section>
  );
}

const headOf = (ok: boolean, steps: PageStep[]): string => { const at = steps.findIndex((s) => s.state === "failed"); return ok ? "Passed" : at >= 0 ? `Failed at step ${at + 1}` : "Failed"; };
const STATE = { passed: "Passed", failed: "Failed", skipped: "Not run" } as const;
function PageResult({ m, outcome, said, steps }: { m: Tests; outcome: Outcome; said: string; steps: PageStep[] }) {
  const ok = outcome.state === "passed", n = steps.filter((s) => s.state === "passed").length;
  // The heading has the step already: the sentence says the reason alone.
  const why = (said || outcome.why || "").replace(/^Failed at step \d+: (.)/, (_, c: string) => c.toUpperCase());
  return (
    <section class="ts-sheet" aria-label="Result">
      <header class="ts-verdict">
        <span class="ts-status" data-tone={ok ? "ok" : "bad"}>{headOf(ok, steps)}</span>
        {outcome.ms !== undefined && <span class="ts-fact num">{sayMs(outcome.ms)}</span>}
        {ok && n > 0 && <span class="ts-fact">{n === 1 ? "1 step" : `${n} steps`}</span>}
        <span class="ts-gap" />
        <Button icon="globe" onClick={() => m.host.show("browser")}>Show in Browser</Button>
      </header>
      {outcome.kept.length > 0 && (
        <section class="ts-checks ts-keeps" aria-label="Kept values">
          <h2>Kept for the next requests</h2>
          <ul>{outcome.kept.map((k) => <li key={k.name}><Icon name="tag" size={14} /><span><code>{`{{${k.name}}}`}</code> <span class="muted">is</span> <b title={secretName(k.name) ? undefined : k.value}>{secretName(k.name) ? "kept" : k.value.slice(0, 60)}</b></span><IconButton icon="copy" size={14} label={`Copy {{${k.name}}} to write in a request`} onClick={() => void m.host.copy(`{{${k.name}}}`).then(() => m.say("Copied"), () => {})} /></li>)}</ul>
        </section>
      )}
      <div class="ts-came">
        {!ok && <p class="ts-check-got ts-page-said">{why}</p>}
        {steps.length > 0 ? (
          <ol class="ts-page-steps">{steps.map((s, i) => (
            <li key={i} data-tone={s.state === "failed" ? "bad" : undefined}>
              <Mark tone={s.state === "passed" ? "ok" : s.state === "failed" ? "bad" : "none"} size={18} />
              <span class="ts-page-say"><span class="sr-only">{`${STATE[s.state]}: `}</span>{s.say}{s.note && <span>{s.note}</span>}</span>
              {s.state !== "skipped" && <span class="num muted">{sayMs(s.ms)}</span>}
            </li>
          ))}</ol>
        ) : <p class="ts-hint ts-page-long">It took longer than half a minute, so the Browser has the steps, and values it kept did not come along.</p>}
      </div>
    </section>
  );
}
