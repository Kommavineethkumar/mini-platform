// Who uses a subscription of the team, or would, and my own answer to it.
import { Button, LinkButton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import type { Person, User } from "./teamSubs";

/** `would`: nobody pays for it yet. `ask`: I am asked, and what I said before is too long ago. `ago`: when somebody said it, where that matters. */
export function Uses({ users, me, would, can, ask, ago, seats, asked, onAsk, onUse }: { users: readonly User[]; me: Person; would?: boolean; can: boolean; ask?: boolean; ago?: (u: User) => string; /** What the answers come to beside the seats that are paid for. */ seats?: string; /** Who asked everyone, and what came of it. */ asked?: ComponentChildren; /** Asks everyone. */ onAsk?: () => void; onUse: (uses: boolean | undefined) => void }) {
  const uses = ask ? undefined : users.find((u) => u.id === me.id)?.uses;
  const says = (u: User) => { const mine = u.id === me.id; return !u.uses ? (mine ? "don't need it" : "doesn't need it") : would ? "would use it" : mine ? "use it" : "uses it"; };
  return (
    <section>
      <h3 class="bi-group mini-home-label">{would ? "Who would use it" : "Who uses it"}</h3>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      {users.length > 0 ? <ul class="bi-users" role="list">{users.map((u) => <li key={u.id} data-flip-key={u.id}><span>{u.id === me.id ? "You" : u.name}</span><span class="muted">{says(u)}{ago?.(u)}</span></li>)}</ul>
        : <p class="muted">Nobody has said yet.</p>}
      {seats && <p class="hint bi-ask">{seats}</p>}
      {asked}
      {can && <fieldset class="bi-use"><legend class="sr-only">{would ? "Would you use it" : "Do you use it"}</legend>
        <Button size="sm" pressed={uses === true} onClick={() => onUse(uses === true ? undefined : true)}>{would ? "I would use it" : "I use it"}</Button>
        <Button size="sm" pressed={uses === false} onClick={() => onUse(uses === false ? undefined : false)}>I don't need it</Button></fieldset>}
      {onAsk && <p class="bi-ask"><LinkButton size="inline" onClick={onAsk}>Ask everyone if they use it</LinkButton></p>}
    </section>
  );
}
