# UI guidelines

People should not be able to tell where Mini ends and your app begins. That does not take a designer; it takes using the same parts, the same colours, the same words and the same manners. This page covers the kit, the tokens, what "native feel" means in practice, motion and accessibility.

## Use the kit

`@mini/kit` is Mini's own component library (Preact). Import it once for its styles, then use the parts:

```ts
import "@mini/kit";                        // tokens.css: colours, type, spacing, motion, light and dark
import { Button, Field, Section } from "@mini/kit";
```

Wrap your root in `class="mini-root"` (or rely on `body`) so text gets Mini's font, size and rendering. The SDK sets the `dark` class on `<html>` from the shell's theme, and every token follows it; you write no dark-mode code.

| Need | Use |
| --- | --- |
| Actions | `Button` (`kind`: none, `primary`, `ghost`, `danger`; `size`: `sm`, `lg`), `IconButton` (always give it a `label`) |
| Text entry | `Field`, `TextArea`, `Select`, `Toggle`, `Checkbox`, `Radio`, `Segmented`, `Tabs` |
| Layout | `Section`, `Card`, `PageHead`, `SubNav`, `SettingRow`, `KV`, `Table` |
| Status | `Pill`, `Badge`, `Spinner`, `Dot`, `StepsBar`, `Skeleton`, `ErrorNote`, `Empty` |
| Data | `Stat`, `Bars`, `HeatGrid`, `SegBar` |
| People and things | `Avatar`, `Who`, `Tile`, `AppIcon`, `Icon` (names in `ui/kit/src/icons.ts`) |
| Overlays | `Dialog`, `Sheet`, `Popover`, `MenuItem`, `Toast`; they trap focus, close on Escape and hold the [occlusion](integrating.md#pop-ups-over-native-pages) |

A small page from these parts:

```tsx file=examples/cap-tour/src/kit.tsx region=page
// A settings-style page built from kit parts: one Section, rows with a title, a hint and a control.
export function Preferences() {
  const [sound, setSound] = useState(true);
  const [name, setName] = useState("");
  return (
    <div class="mini-root" style={{ padding: 20, maxWidth: 420 }}>
      <Section title="Reminders" sub="When to nudge you">
        <SettingRow first title="Play a sound" sub="A short tick when a reminder is due" control={<Toggle on={sound} onChange={setSound} label="Play a sound" />} />
        <SettingRow title="Name" control={<Field value={name} onInput={setName} placeholder="Optional" />} />
      </Section>
    </div>
  );
}
```

Do not build your own buttons, switches or dialogs unless the kit really lacks the part. When it does, use its tokens so yours still fits.

## Tokens

Never write a colour or a font. Use the CSS variables from `tokens.css`, which change with the theme:

| Group | Tokens |
| --- | --- |
| Surfaces | `--ground` (your page), `--raised`, `--field`, `--side`, `--pop` (menus and dialogs) |
| Text | `--ink`, `--ink2`, `--muted`, `--faint` |
| Lines and states | `--hair`, `--hair2`, `--hair3`, `--sel`, `--hover`, `--press` |
| Meaning | `--accent`, `--agent` (orange: the AI is acting), `--progress`, `--ok`, `--danger`, `--private`, each with `-ink` and `-wash` versions |
| Type | `--font`, `--mono`; sizes `--fs-meta` 11, `--fs-sm` 12, `--fs-body` 13, `--fs-title` 14, `--fs-lead` 15, `--fs-head` 20 |
| Shape | `--r-xs` 4, `--r-sm` 6, `--r-md` 8, `--r-lg` 10, `--r-xl` 12 |
| Motion | `--dur-fast` 120 ms, `--dur-base` 150 ms, `--dur-layout` 280 ms, `--ease` |

Helper classes: `.muted`, `.faint`, `.num` (tabular figures: use for any number that changes), `.mono`, `.cap` (small caps label), `.ell` (single-line ellipsis).

The body text is 13 px. Mini is dense on purpose; do not scale everything up. Use the system font, which the tokens already do, so macOS gets San Francisco, Windows gets Segoe UI and Linux gets the system sans.

## Native feel

* **Keyboard first.** Every control reachable by Tab, Enter and Space, Escape closes what opened, arrow keys move within a list. Show shortcuts in menus with `Kbd`. Do not trap focus outside dialogs.
* **Real elements.** `<button>`, `<input>`, `<label>`. Not clickable `div`s.
* **Text selection and the cursor.** Text people may want to copy is selectable. Only controls get a pointer cursor.
* **Right-click and menus.** Use `mini.ui.contextMenu` for a context menu so it matches the system's; it is drawn by the shell and appears above everything.
* **Titles.** Set the pane title with `mini.ui.setTitle(title, subtitle?)`, and keep it current: it is what the person sees in the tab and in the Library.
* **Resizing.** Your view lives in panes of any size from a narrow sidebar panel (about 300 px) to a full page. No fixed widths larger than the narrowest slot you declared, and no horizontal scroll.
* **Loading.** Show the layout first and fill in (`Skeleton`, `Spinner` after a short delay). Never a blank page.
* **Empty.** Say what is missing and offer the next step:

```tsx file=examples/cap-tour/src/kit.tsx region=empty
// An empty state says what is missing and offers the next step.
export const NoItems = ({ onAdd }: { onAdd: () => void }) =>
  <Empty icon="plus" title="No items yet" sub="Add your first one to get started." action={<Button kind="primary" onClick={onAdd}>Add item</Button>} />;
```

* **Errors in plain words.** Show the host's message; it is already written for people. `ErrorNote` does this. Do not show codes, stack traces or "Something went wrong".
* **Destructive actions.** Ask once, name the thing and say what will be lost, with a danger button labelled with the verb:

```tsx file=examples/cap-tour/src/kit.tsx region=dialog
// Confirm before something that cannot be undone. Dialog traps focus, closes on Escape and, in the shell, holds
// the occlusion for you, so native pages do not cover it.
export function ConfirmDelete({ onDone }: { onDone: (deleted: boolean) => void }) {
  const [error, setError] = useState<string | null>(null);
  async function remove() {
    try { await mini.call("captour.kv.v1", {}); onDone(true); } catch (e) { setError((e as Error).message); }
  }
  return (
    <Dialog title="Delete this list?" sub="Its 12 items go too. This cannot be undone." width={380} onClose={() => onDone(false)}
      footer={<><Button onClick={() => onDone(false)}>Cancel</Button><Button kind="danger" onClick={remove}>Delete list</Button></>}>
      <ErrorNote error={error} />
    </Dialog>
  );
}
```

## Words

* Sentence case everywhere: "Add item", not "Add Item".
* Buttons are verbs naming the result: "Delete list", "Save note", "Log water". Not "OK", "Yes" or "Submit".
* Titles say what it is, not what it does: "Daily goal (ml)".
* Short. If a sentence explains how to use a control, the control needs fixing.
* No exclamation marks, no emoji in the interface, no "Oops". Be calm and specific.
* Say "you" and "your" for the person's things; say what the app did in the past tense ("Saved 3 notes").
* Do not mention "AI" for its own sake; say what is happening ("Summarising your notes").

## Motion

Mini's motion is quick and quiet: 120 ms for hover and colour, 150 ms for small state changes, 280 ms for things that move (panes, sheets), 400 ms for an entrance, one easing curve (`--ease`). Nothing bounces except a small overshoot on pop-ups.

* Animate **opacity and transform** only; do not animate width, height or top/left.
* Use the duration and easing tokens in CSS (`transition: opacity var(--dur-base) var(--ease)`).
* Do not animate what is not visible: stop loops when `visibility` is `false`.
* **Reduced motion is a rule, not a feature.** When the person turns Reduce Motion on in Mini (or in the system), movement becomes a short fade and loops stop. The kit does this for its own parts. For yours:

```tsx file=examples/cap-tour/src/kit.tsx region=motion
// Your own animation: use the kit's tokens, and skip movement when the person asked for less.
export function slideIn(el: HTMLElement) {
  if (reducedMotion()) return;
  el.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 150, easing: "cubic-bezier(.2,.8,.2,1)" });
}
```

In CSS, wrap movement in `@media (prefers-reduced-motion: no-preference)`, or read `html[data-motion="reduced"]`.

## Accessibility

1. **Label everything.** Every control has a visible label or an `aria-label`; icon buttons always. Inputs have a `<label>`.
2. **Focus is visible.** The kit's focus ring comes from `:focus-visible`. Never write `outline: none` without a replacement.
3. **Contrast.** The tokens are chosen for readable contrast in both themes, so do not override them. Do not put `--faint` text on a `--ground` that matters; it is for hints.
4. **Not by colour alone.** Pair colour with text or an icon: a red dot also says "Failed".
5. **Roles and live regions.** Lists are lists, tables are tables. Announce changes that happen without focus (a saved confirmation) with `aria-live="polite"`.
6. **Targets.** Controls are at least 24 px tall (the kit's row is 28 px). Do not make small targets closer than 4 px.
7. **Zoom and text size.** Use `rem` or the tokens, not fixed pixel heights on text containers.
8. **Test it.** Tab through your view with no mouse; switch to dark; turn on Reduce Motion; then repeat in a narrow pane.

## Checklist

* Uses `@mini/kit` and tokens only, no hard-coded colours or fonts.
* Works at 300 px and at full page, in light and dark.
* Everything reachable and operable by keyboard.
* Loading, empty and error states exist.
* Plain, short, sentence-case words; verbs on buttons.
* No timers or animation while hidden.
* Reduced motion respected.
