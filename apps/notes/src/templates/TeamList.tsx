// The team's templates in the sheet "Your templates" (labs): who shared each, a copy of one's own in one press, and for whoever may
// change what the team shares, renaming and removing with Undo. Words from teammates are only ever drawn as text.
import { Button, ErrorNote, Field, IconButton, Spinner } from "@mini/kit";
import { MAX_NAME, blanksOf, nameTaken, type Template } from "./model";
import type { Did, Naming, Outcome } from "./Sheets";
import { sharer, type TeamTemplate } from "./team";
import type { TeamTemplates } from "./useTeamTemplates";

export function TeamList({ team, busy, did, run, say, naming, setNaming, stop, focus, onCopy }: {
  team: TeamTemplates; busy: boolean; did: Did | null;
  run: (work: () => Promise<Outcome>, then: () => void) => Promise<void>; say: (did: Did) => void; naming: Naming | null; setNaming: (n: Naming | null) => void; /** Put the new name away. */ stop: () => void; /** Where the keyboard goes next. */ focus: (selector: string) => void;
  onCopy: (t: TeamTemplate) => Promise<Template | string>;
}) {
  const fixed = busy || !team.live;
  const copy = (t: TeamTemplate) => {
    let made: Template | null = null;
    void run(async () => { const got = await onCopy(t); if (typeof got === "string") return got; made = got; return null; }, () => say({ words: `“${made?.name ?? t.name}” is one of yours now. Change it as you like.`, at: made?.id ?? "" }));
  };
  const taken = !!naming && !busy && nameTaken(naming.name, team.list, naming.id);
  const rename = () => {
    if (!naming || fixed || taken || !naming.name.trim()) return;
    const { id, was, name } = naming;
    if (name.trim() === was) { stop(); return; }
    void run(() => team.rename(id, name), () => { setNaming(null); say({ words: `“${was}” is now “${name.trim()}” for everyone.`, at: id, undo: () => team.rename(id, was, name.trim()) }); });
  };
  const remove = (t: TeamTemplate) => void run(() => team.remove(t.id), () => say({ words: `Removed “${t.name}” for everyone. Notes made from it stay as they are.`, at: t.id, undo: () => team.putBack(t) }));
  return (
    <section aria-label="Your team's">
      <h3 class="tpl-h">Your team's</h3>
      {team.state === "failed" ? <div class="tpl-none-yet"><ErrorNote error="Your team's templates could not be opened." /><Button size="sm" onClick={team.retry}>Try again</Button></div>
        : team.state === "loading" ? <div class="tpl-none-yet"><Spinner /> Reading your team's templates…</div>
        : <>
          <p class="tpl-say">{!team.live ? "You are offline. You can use these, and change them when you are back."
            : !team.canWrite ? `Everyone in ${team.where} can use these. You can't change them, but you can take a copy.`
            : team.list.length ? `Everyone in ${team.where} can use these.` : `None yet. Share one of yours, and everyone in ${team.where} finds it here.`}</p>
          <div class="tpl-did"><span role="status">{did?.words}</span>
            {did?.undo && <Button size="sm" disabled={fixed} onClick={() => { const { undo, at } = did; if (undo) void run(undo, () => say({ words: "Undone.", at })); }}>Undo</Button>}</div>
          {team.list.length > 0 && <ul class="tpl-list">
            {team.list.map((t) => {
              const blanks = blanksOf(t.text).join(", ");
              return (
                <li key={t.id} data-id={t.id}>
                  {naming?.id === t.id ? (
                    <div class="tpl-rename">
                      <Field ariaLabel={`New name for ${t.name}`} value={naming.name} onInput={(v) => setNaming({ ...naming, name: v.slice(0, MAX_NAME) })} onEnter={rename} error={taken ? "Your team has a template with this name. Choose another." : naming.name.trim() ? undefined : "Give it a name."} />
                      <Button size="sm" onClick={stop}>Cancel</Button>
                      <Button size="sm" kind="primary" disabled={fixed || taken || !naming.name.trim()} onClick={rename}>Rename</Button>
                    </div>
                  ) : <>
                    <span class="tpl-name"><b title={t.name}>{t.name}</b><span title={`Shared by ${sharer(t, team.me)}${blanks && ` · To fill in: ${blanks}`}`}>Shared by {sharer(t, team.me)}{blanks && ` · To fill in: ${blanks}`}</span></span>
                    <Button size="sm" label={`Copy ${t.name} to your own templates`} title="Copy to your own templates" disabled={busy} onClick={() => copy(t)}>Copy</Button>
                    {team.canWrite && <IconButton icon="edit" label={`Rename ${t.name}`} disabled={fixed} onClick={() => { setNaming({ id: t.id, was: t.name, name: t.name }); focus(".tpl-rename input"); }} />}
                    {team.canWrite && <IconButton icon="trash" label={`Remove ${t.name} for everyone`} disabled={fixed} onClick={() => remove(t)} />}
                  </>}
                </li>
              );
            })}
          </ul>}
        </>}
    </section>
  );
}
