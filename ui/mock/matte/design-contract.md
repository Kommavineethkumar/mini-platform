# Design contract — Mini, Matte

The decision record behind `DESIGN.md`, following Open Design's `reference-design-contract`
workflow: lock the job, read the evidence, split each reference into keep / change /
do not copy, freeze one direction, then build to it.

## The job

A separate, fourth design for Mini's window: as minimal as it can get, no feature lost,
Browser and Agent first. It has to feel made by someone who thought about it, not styled.

## Evidence

| Source | Confidence | What it gave |
| --- | --- | --- |
| The toolbar image you shared (matte pill, blue key, dashed divider, dot grip, inset "Copy All") | provided | The material, the five marks, the one blue |
| Two screenshots in `mini-platform-design-explorations/reference` (a dark chat app) | provided | A calm two-line list, replies without boxes, your own message as the only bubble, one field at the bottom |
| The product (`ui/shell`, `ui/kit`, the six apps, "Open Agent beside") | observed | The apps, the features that must survive, Google Sans, split view |
| Open Design `craft/anti-ai-slop.md`, `craft/color.md` | observed | Accent at most twice per screen, no pure black, no decorative gradients, no emoji icons, no filler copy |
| Open Design design systems `skeumorphism`, `raycast`, `arc` | observed | Depth from layered shadows with a top highlight; a list that hides beside the page |

Open Design itself is not installed on this machine. Its public library was read from
the repository; its app and daemon were not run.

## Keep / change / do not copy

**Toolbar image**
- Keep: matte finish, raised against inset, one saturated colour, dashed seams, dot grip, thin round-capped icons, large radii.
- Change: it is a single toolbar; here its vocabulary is given meanings and applied to a whole window.
- Do not copy: its icons, its layout, its "Copy All" label, its exact hex values.

**Chat screenshots**
- Keep: the quiet list, the lack of boxes around replies, the single input.
- Change: no avatars or mascots, no second colour for names, no always-open sidebar.
- Do not copy: the product's characters, names or copy.

## The direction, in one paragraph

The reference image is not only a style, it is a small physical model: a dark tray
sticks out from under a raised bar. Matte takes that literally at window scale. The
page is a raised sheet; what you navigate is on the layer under it; you pull the sheet
aside to see it. Each of the image's five details is given one job and never a second
one, so the look is also the manual: raised means press, inset means holds, blue means
here, dashed means seam, dots mean drag.

## Why not the earlier directions

- The first mocks restyled the same crowded layout. This one removes the tab strip, the
  toolbar rows and the sidebar as standing furniture.
- Shapes, Spine and Pearl each had one trick. This one has a rule set that also
  decides the cases nobody drew yet.

## Risks and unknowns

- The address at the bottom is a habit change for a desktop browser. The bar can be dragged to the top.
- Hover-to-reveal is not reachable by touch or keyboard, so the edge drag, the pin key and Ctrl/Cmd+B do the same job.
- Real web pages are colourful; the mock's pages are neutral. How the blue holds up beside real sites is untested.
- The four smaller apps are shown as static panes only.

## Quality gate

- [ ] One blue per screen, two at most while the Agent works.
- [ ] Every raised thing can be pressed, every grip can be dragged.
- [ ] No solid divider lines.
- [ ] Text contrast at least 4.5:1 in dark and light.
- [ ] Keys at least 44px.
- [ ] Works with reduced motion.

## Handoff to the build

Files: `index.html`, `matte.css` (tokens at the top, both themes), `matte.js` (state and
rendering, no dependencies). Fonts are loaded from `ui/kit/src/fonts`. To take this into
the product, map the tokens in section 2 of `DESIGN.md` onto the kit's tokens first, then
build the sheet and the bar as shell components; the app views do not need to change.
