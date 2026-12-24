// Rows of names and values, with one empty row always waiting at the end. A row that holds a secret says so under itself.
import { Icon, IconButton, LinkButton } from "@mini/kit";
import { useRef } from "preact/hooks";
import { carriesSecret } from "../core/secrets";
import { type Pair, newId } from "../core/types";

interface Props {
  items: Pair[]; onChange: (items: Pair[]) => void;
  /** What one row is called: "Header", "Query". */
  what: string; namePlaceholder?: string; valuePlaceholder?: string;
  /** False where a row cannot be switched off. */
  switches?: boolean; onVault?: (id: string) => void; vaultBusy?: boolean;
}
const EMPTY: Pair = { id: "", name: "", value: "" };

export function Pairs({ items, onChange, what, namePlaceholder = "Name", valuePlaceholder = "Value", switches = true, onVault, vaultBusy }: Props) {
  // The waiting row already has the id it will be saved under, so its field keeps the keyboard when it becomes a real one.
  const next = useRef(newId("p")), box = useRef<HTMLFieldSetElement>(null);
  if (items.some((p) => p.id === next.current)) next.current = newId("p");
  const rows = [...items, { ...EMPTY, id: next.current }];
  const set = (p: Pair, patch: Partial<Pair>) => {
    const { lost: _lost, ...rest } = p, now = { ...rest, ...(patch.value === undefined && p.lost ? { lost: true } : {}), ...patch };
    onChange(items.some((x) => x.id === p.id) ? items.map((x) => (x.id === p.id ? now : x)) : [...items, now]);
  };
  const remove = (i: number) => { onChange(items.filter((_, j) => j !== i)); requestAnimationFrame(() => box.current?.querySelectorAll<HTMLInputElement>("input.ts-pair-name")[Math.min(i, items.length - 1)]?.focus()); };
  return (
    <fieldset class="ts-pairs" ref={box} aria-label={what}>
      {rows.map((p, i) => {
        const real = i < items.length, secret = real && !p.off && carriesSecret(p.name, p.value), name = p.name || `${what} ${i + 1}`;
        return (
          <div key={p.id} class="ts-pair" data-off={p.off ? "" : undefined} data-secret={secret ? "" : undefined}>
            {switches && (real ? <label class="ts-pair-on"><input type="checkbox" checked={!p.off} aria-label={`Send ${name}`} onChange={(e) => { const { off: _off, ...on } = p; onChange(items.map((x) => (x.id === p.id ? (e.currentTarget.checked ? on : { ...p, off: true }) : x))); }} /></label> : <span class="ts-pair-on" />)}
            <input class="inp ts-pair-name" value={p.name} placeholder={real ? "" : namePlaceholder} aria-label={`${what} name`} spellcheck={false} autocapitalize="off" autocorrect="off" onInput={(e) => set(p, { name: e.currentTarget.value })} />
            <input class="inp ts-pair-value" value={p.value} placeholder={p.lost ? "Type it again" : real ? "" : valuePlaceholder} aria-label={real ? `Value of ${name}` : `${what} value`} spellcheck={false} autocapitalize="off" autocorrect="off" onInput={(e) => set(p, { value: e.currentTarget.value })} />
            {real ? <IconButton icon="x" label={`Remove ${name}`} size={14} onClick={() => remove(i)} /> : <span class="ts-pair-x" />}
            {secret && <p class="ts-pair-note"><Icon name="lock" size={12} />Kept only until Tests closes.{onVault && <LinkButton onClick={() => onVault(p.id)} disabled={vaultBusy}>Keep it in Vault</LinkButton>}</p>}
            {p.lost && !p.value && <p class="ts-pair-note"><Icon name="lock" size={12} />Passwords and keys are not saved, so this one is empty.</p>}
          </div>
        );
      })}
    </fieldset>
  );
}
