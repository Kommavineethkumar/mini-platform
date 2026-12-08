// Publish to…: the scope as option cards (the vision's `opts`): one radiogroup, a card per place with its name and who can install.
// Arrow keys move the choice (and focus) like native radios; only the chosen card is in the tab order.
import { useRef } from "preact/hooks";
import { ListRow } from "@mini/kit";
import type { PublishScope } from "../common/scopes";

const KIND_WORD: Record<string, string> = { user: "Private", project: "Project", workspace: "Workspace", org: "Organisation", public: "Public" };

export function ScopeCards(props: { scopes: PublishScope[]; value: string; onChange: (value: string) => void; label?: string }) {
  const group = useRef<HTMLDivElement>(null);
  const live = props.scopes.filter((s) => !s.disabled);
  const move = (e: KeyboardEvent, from: string) => {
    const k = e.key;
    const step = k === "ArrowDown" || k === "ArrowRight" ? 1 : k === "ArrowUp" || k === "ArrowLeft" ? -1 : 0;
    if (!step || !live.length) return;
    e.preventDefault();
    const i = live.findIndex((s) => s.value === from);
    const to = live[(i + step + live.length) % live.length]!;
    props.onChange(to.value);
    group.current?.querySelector<HTMLElement>(`[data-scope="${CSS.escape(to.value)}"]`)?.focus();
  };
  const chosen = props.scopes.some((s) => s.value === props.value && !s.disabled) ? props.value : live[0]?.value;
  return (
    <div ref={group} class="pub-scopes" role="radiogroup" aria-label={props.label ?? "Who can install it"}>
      {props.scopes.map((s) => (
        <ListRow key={s.value} class="pub-card" role="radio" size="lg" wrap data-scope={s.value} selected={s.value === chosen} disabled={Boolean(s.disabled)}
          tabIndex={s.value === chosen ? 0 : -1} title={s.label} sub={s.disabled ?? s.hint} meta={KIND_WORD[s.scope.kind]}
          onClick={() => props.onChange(s.value)} onKeyDown={(e: KeyboardEvent) => move(e, s.value)} />
      ))}
    </div>
  );
}
