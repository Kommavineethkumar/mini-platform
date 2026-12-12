# Theme frames: decisions taken on SPEC §8 open questions

Branch `design-system/frames-fidelity`. These are the defaults the owner gave for the frames fidelity pass, recorded so they can be reversed deliberately. Each one names the question it settles (SPEC §8 numbering), the decision, and where it shows in the code.

| § 8 | Question | Decision used | Where it shows |
|---|---|---|---|
| 3 | Replica target | Each frame's own mock (`ui/mock/designs/<pack>.*`, `ui/mock/matte/`, `ui/mock/index.html` for Tint, all on `ui/mock/core/`) is the target for that frame's chrome. Not `Tokens.dc.html`, not the vision screens. | All per-frame fixes in `research/frames-fidelity.md`. |
| 1 | Motion durations | The shipped product values (`--dur-*`, 70–170ms) apply unless the frame's mock sets its own duration for a part. In that case the mock's value is used as a named frame property (for example Dial `--dl-fade: .15s`; Tint `.22s` spring). Reduced motion still removes them. | `--dl-fade`, Tint grip/strip transitions, Ruler background transition. |
| — (contradiction) | Radius scalar vs fixed shapes | A radius that is a fixed shape in the mock (half-height pills, the mock's own radius scale) stays a literal or a named frame property, so the pack's `radius` scalar does not distort it. Radii the mock derives from its scale use the kit `--r-*` tokens and follow the scalar. | Pearl `--is-tag-r`, Dial `--dl-row-r`, Tint `--tint-r-*`, Sheet 24px well. |
| — (contradiction) | Mock ids vs frame ids | The mapping is pack → frame: night→lamp, tint→tint, shapes→wall, poster→poster, matte→sheet, spine→ruler, pencil→leaf, pearl→island, dial→dial (from each `themes/<pack>/theme.json`). Ids were not renamed. | `ui/shell/src/themes/*/theme.json`. |
| 11 | User-adjustable axes | Accent, light/dark, density, text size and Classic vs Liquid Glass stay user-adjustable under every frame. The frame owns geometry, and colours come from semantic roles. Where a mock size is fixed, compact density still takes the kit's 2px off (Tint, Pearl). | Customisation table in `research/frames-fidelity.md`. |
| 4 | Accent | A frame never hard-codes the accent. It uses `--accent`/`--sys-accent`, so a user accent replaces the pack's. Packs whose mock shows selection in ink (Night, Poster, Matte, Pearl) keep ink at rest. | Rendered check, orange accent, all nine packs. |
| 6 | Pearl solid material | Not changed. The pass matched the solid Pearl mock and left the Liquid Glass look to the shared material rules. | `island.css` |
| 2 | Theme frames rebase | Already settled before this pass (merged into integration); this pass built on it. | — |

Not decided here (no default was given and the pass did not need one): 5 (body half-steps; frames that need 11.5/12.5/14/15px use named `calc(Npx * var(--text-scale))` properties), 7, 8, 9, 10, 12, 13, 14, 15.

New frame-level properties added because no kit token has the value: `--is-lh`, `--is-well-fs`, `--is-tag-r` (island); `--dl-row-r`, `--dl-fade`, `--dl-pulse-dip` (dial); `--leaf-lh` (leaf); `--ruler-shade`, `--ruler-field-fs` (ruler); `--tint-fs-*`, `--tint-r-*`, `--tint-btn`, `--tint-spring` and others (tint, listed in its section); `--wall-app-r` (wall); `--po-lh` (poster); `--frame-key-radius`, `--frame-tile-radius` (sheet).
