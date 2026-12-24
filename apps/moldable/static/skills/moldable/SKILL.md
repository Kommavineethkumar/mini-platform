---
name: moldable
description: Explore code and data as live objects with Moldable: run a small script, get typed views (table, graph, treemap) back, and keep findings as notebook pages.
---

Use `moldable.eval.v1` instead of reading many files when a question is about structure, size, history or relationships.

1. Write a short MoldScript (JavaScript without classes). `await` works. Useful globals: `fs.files()`, `fs.read(path)`, `git(...args)` (read-only history commands; returns stdout), `JSON`, `Math`, `Map`, `Set`.
2. End with the object you want to look at, for example `(await fs.files()).filter((f) => f.path.endsWith(".rs"))`. The reply lists the object's views (titles) and renders the first one as text. Ask for another with `view: "<title>"`.
3. If no view answers the question, define one in the same script with `defineView({ title, when: (v) => ..., build: (v) => table(v) })`. Builders: `text code list table tree graph bars treemap`. It is saved as a tool and applies to later objects of that shape. For a poll or a list that a team fills in, use `together: (team) => ({ say, picks: [{ label, detail, on, press }], ask: { label, button, press } })` in place of `when` and `build`; only a `press` may call `team.set(key, value)`, `team.add(value)` or `team.setMine(value)`, and the person shares the view themselves.
4. Put what you learned in a page with `moldable.page.write.v1` (markdown; ```moldscript fences are runnable, ```moldscript example fences are checked by `moldable.examples.run.v1`).

Limits: scripts stop after 5 million steps; there is no network and no file writing; a failed script returns the error with the call frames and their local variables so you can fix it and rerun.
