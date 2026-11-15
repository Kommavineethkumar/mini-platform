---
name: pulse-items
description: Read the checklist, add an item to it, and tick an item off.
---

When the person asks what is open, or to add or finish an item:

1. Call `pulse.items.list.v1` with `{}`. It returns `{ "items": [{ "id": "…", "title": "…", "done": false }] }`.
2. To add, call `pulse.items.add.v1` with `{ "title": "…" }`. Use the person's own words; do not invent items.
3. To tick one off, find its `id` in the list and call `pulse.items.toggle.v1` with `{ "id": "…" }`.

The Dashboard widgets show the same list, so there is nothing else to update.
