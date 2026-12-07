# Mini design hub

A clickable design exploration of all of Mini and its apps (Dec 3-4, 2026). Open `index.html` in a browser; no build step.

- `index.html`: home, the five concepts to build first, and the checklist of all 640 product flows.
- `shell.html`, `sidebar.html`, `start.html`, `agent.html`, `command.html`, `browse.html`, `apps.html`, `portal.html`, `settings.html`: one area each, with bold concepts and every flow of that area clickable step by step (`page.html#flow=ID`).
- `story.html`: a day with Mini, one clickable story across every area.
- `frontier.html`: ten wild ideas for Mini in three years.
- `mobile.html`: Mini on phone and tablet (companion first).
- `sidebar-prototype.html`: the recommended sidebar (Rooms with Kin) playable in a whole Mini window, with a guided tour.
- `moonshots.html`: four ideas that try for a 5 on surprise (Stain, Bait, Customs, Leave it out).
- `rooms-spec.html` and `ROOMS-SPEC.md`: build-ready spec for Rooms, the first sidebar build.
- `trust-spec.html` and `TRUST-SPEC.md`: build-ready spec for the one approval card and the Trust ledger.
- `CRITIQUE.md`: every concept scored for surprise, usefulness and feasibility, which drove the bolder replacements.
- `language.html`: one Mini design language (principles, shared parts, motion, materials, platforms) and "Parked, now finished": every parked idea, finished.
- `flows.html`: every flow in the plain player. `FLOWS.md` is the inventory; `flows-data.js` is generated from it by `gen-flows-data.py`.
- `PRODUCT.md`: the product and design doc, decisions that are open, and the flow checklist.
- `sidebar-mocks.html`: a copy of `../sidebar-redesign/mocks.html` so the hub's links work when published.
- `canvas/project/`: source of the Figma-style design canvas (a claude.ai Design artifact).

Nothing here has been checked in a real browser yet; pages pass syntax and stub-DOM checks only.
