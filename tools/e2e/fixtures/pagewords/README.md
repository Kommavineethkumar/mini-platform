# Pages for "Find pages by what they said"

Used to look at the feature in the real app (docs/design/find-by-words.md). Pages on this computer are never kept, so serve them through a proxy as sites of their own, for example `http://coast.example/harbour.html`.

| Page | What it should do |
|---|---|
| `bread.html`, `harbour.html` (English), `baeckerei.html` (German), `nulagam.html` (Tamil) | Kept after about ten seconds, or once scrolled. "brass telescopes", "konigstrasse kasekuchen" and "நூலகம் வாசம்" find them |
| `changes.html`, then `changes-later.html` at the same address | "millstone" finds the first. Opening it shows Mini's copy from that day |
| Any of them, then nothing at that address | The same, for a page that is gone |
| `signin.html` | Never kept: it asks for a password |
| `mail.html` | Never kept: three unread letters and a way to sign out |
