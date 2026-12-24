# The Labs page

Settings › Labs has a switch for every lab in `ui/shell/src/state/labs.ts`. There are more than two hundred, so each one
belongs to a group: the mini app it is part of, or a part of Mini itself.

## Where a lab goes

* **The switch is in an app's settings** (`switch.kind` is `"app"`): it is in that app's group already. Say nothing.
* **The switch is Mini's own** (`switch.kind` is `"core"`): add `place` beside `switch`.
  * If the lab changes one mini app, use the app: `place: BROWSER_APP`, or `"dev.mini.notes"`.
  * If it changes Mini itself, use the part where a person would look for it. The parts and their names are `LAB_PARTS` in
    `ui/shell/src/state/labPlaces.ts`.

```ts
{
  id: "tabcards",
  // name, sentence, where
  switch: { kind: "core", key: "labs.tabcards" },
  place: "sidebar",
},
```

Choose by where the result shows, not by how it is built. When two parts fit, choose the one its `where` names first.
`state/labPlaces.ui.test.ts` fails for a core lab with no place and for a group with no labs. Add a part only when several labs
have nowhere to go: a short list of groups is what makes the page easy to scan.
