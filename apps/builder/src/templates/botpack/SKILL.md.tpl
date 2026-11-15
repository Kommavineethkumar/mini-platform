---
name: support-desk
description: Answer a support request with the team's saved replies, and log how the case ended.
---

When the person hands you a support request:

1. Call `desk.macros.list.v1` with `{}` to read the team's saved replies.
2. Draft an answer from the closest reply. Keep the person's facts; do not promise dates or refunds.
3. Show the draft. Send nothing yourself: the person sends it.
4. When they say how it ended, call `desk.cases.log.v1` with `{ "summary": "…", "outcome": "answered" }`. The outcome is `answered`, `escalated` or `waiting`.

If the request is about billing, a security problem or an outage, say so and hand it over instead of answering.
