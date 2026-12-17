# The app kit (Builder)

A generated html app is one file with a 16 KB target. A good part of every file used to be the same CSS: the colour
variables for light and dark, the page, a card, buttons, inputs, the empty state. The model re-wrote it in every app,
and it left less room for what the app does.

## What it does

Mini now supplies that CSS. `apps/builder/src/core/app/kit.ts` holds one small stylesheet (under 5 KB), and both the
preview (`buildAppDoc`) and the installed page (`appPackage`) put it in the page as `<style data-mini-app-kit>`, after
Mini's own tokens and before the app's own `<style>`. The two documents get the same text, so an app looks the same in
Builder and in Mini.

The kit gives an app:

- **Colour variables:** `--page`, `--card`, `--border`, `--text`, `--muted`, `--accent`, `--accent-soft`, `--danger`,
  `--on-accent`. These are the names the prompt has always taught. `--muted`, `--accent`, `--danger` and `--on-accent`
  are Mini's own (tokens.css, and the shell's accent set on `<html>`), so the kit never declares them. The other five
  are mapped onto Mini's surfaces by the theme bridge (`sanitize.ts`); the kit declares the same names with the old
  palette, light and dark, for a page the bridge has not reached.
- **The page:** border-box sizing, body font, size and colours, `h1` and `h2` sizes, no stray margins.
- **Classes:** `.page` (`.wide`), `.panel`, `.toolbar`, `.grow`, `.button` (`.primary`, `.danger`, `.icon`), `.label`,
  `.field`, `.list`, `.item`, `.sub`, `.tag`, `.empty`, `.dialog`. None is a class of Mini's own kit, so no rule of
  tokens.css reaches a generated app through them (a test checks).

The DESIGN BRIEF of the system prompt now says: these variables and classes exist, use them, never redefine the
variables, write CSS only for what is particular to this app. Its kit lines are built from the same tables as the
stylesheet (`APP_KIT_PROMPT`), and tests hold the prompt to exactly the kit's classes and variables.

## Apps made before the kit

They carry their own full CSS and must look as they did. Three things keep that true:

1. The app's own `<style>` comes after the kit, so on a tie its rule wins.
2. A kit class the app has **its own rule for** (a selector that ends in that bare class: `.item`, `li.item`,
   `.list .item`) is left out of that app's kit whole, with the classes that only work on it. Two half-styles never mix.
   A second class or a state (`.item.done`, `.item:hover`) does not count, so a new app can extend a kit class.
3. The page rules (box-sizing, body, headings) are left out for an app that declares `--page` itself, which every app
   made before the kit does.

The prompt tells the model the same rule: a rule of its own for a kit class replaces Mini's.

## Sizes

The numbers were looked at together and kept; the comment above `MIN_TOKENS` in `core/app/prompt.ts` has the sums. In
short: a new app's reply budget is 9,000 tokens, which holds about 20 KB at the engine's own estimate and about 17.5 KB
for a token-dense file, so 16 KB stays the target. The kit frees about 2.5 KB of each file for behaviour. Raising the
target needs a larger reply budget first.

## Not done

- The kit is checked as text. No test renders an app in a real browser and compares pixels, light or dark.
- An app made before the kit that leaves a kit class name unstyled but uses it in its markup would pick up the kit's
  rule for it. That needs an app that used, say, `class="tag"` without styling it.
- The kit is inlined in every installed page (it is not served from `/shared/v1/`), so a later change to it reaches an
  installed app only when it is installed again.

## Code

- `apps/builder/src/core/app/kit.ts`: the stylesheet, the class and variable tables, `appKitCss`, `appKitStyle`.
- `apps/builder/src/core/preview.ts`, `core/package.ts`: where it is put in the page.
- `apps/builder/src/core/app/prompt.ts`: the DESIGN BRIEF and the size sums.
- `apps/builder/test/app-kit.test.ts`.
