// Who uses a subscription of the team, or would, and my own answer to it.
import { Button } from "@mini/kit";
import type { Person, User } from "./teamSubs";

/** `would`: nobody pays for it yet. */
export function Uses({ users, me, would, can, onUse }: { users: readonly User[]; me: Person; would?: boolean; can: boolean; onUse: (uses: boolean | undefined) => void }) {
  const uses = users.find((u) => u.id === me.id)?.uses;
  const says = (u: User) => { const mine = u.id === me.id; return !u.uses ? (mine ? "don't need it" : "doesn't need it") : would ? "would use it" : mine ? "use it" : "uses it"; };
  return (
    <section>
      <h3 class="bi-group">{would ? "Who would use it" : "Who uses it"}</h3>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      {users.length > 0 ? <ul class="bi-users" role="list">{users.map((u) => <li key={u.id} data-flip-key={u.id}><span>{u.id === me.id ? "You" : u.name}</span><span class="muted">{says(u)}</span></li>)}</ul>
        : <p class="muted">Nobody has said yet.</p>}
      {can && <fieldset class="bi-use"><legend class="sr-only">{would ? "Would you use it" : "Do you use it"}</legend>
        <Button size="sm" pressed={uses === true} onClick={() => onUse(uses === true ? undefined : true)}>{would ? "I would use it" : "I use it"}</Button>
        <Button size="sm" pressed={uses === false} onClick={() => onUse(uses === false ? undefined : false)}>I don't need it</Button></fieldset>}
    </section>
  );
}
