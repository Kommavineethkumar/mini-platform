---
name: sprint-triage
description: Rank sprint tickets by impact over effort and save the list to the workspace.
---

When the person asks you to triage tickets:

1. Give each ticket an impact and an effort from 1 to 5. Ask when you are unsure; do not invent numbers.
2. Call `triage.score.v1` with `{ "items": [{ "title": "…", "impact": 4, "effort": 2 }] }`. It returns them best first.
3. Show the ranked list. Only after the person agrees, call `triage.save.v1` with the same items to write `triage.md` into the workspace folder.
