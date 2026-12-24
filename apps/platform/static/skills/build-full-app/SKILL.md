---
name: build-full-app
description: Build a full app for Mini as a project of many files, with a real database, with or without a server behind the screen. Use when someone asks for an app that holds a lot of data, has several screens, needs a server, another language or packages, or asks for a proper project.
---

Work as you would in any code project: read, write, run, read the errors, fix, run again.

1. Start: `platform.project.new.v1` with a stack, the first of these that fits. Then read the README it returns. It says what the app may do and how its parts talk.
   - `react-web`: up to about 100,000 rows in all, and everything it does can be done in the page. No server, so it runs on a Mac, Windows, Linux and phones, and the person needs no other program. Each action opens the whole database, about two seconds for 50,000 rows.
   - `react-python`: more data than that, big files, heavy work on data, or work that Python's standard library does well. Its server has not been made for Windows yet, and phones cannot run it.
   - `react-node`: the same needs, when an npm package does the work or the person's own code is TypeScript.
   Ask the person only when their answer decides it, such as whether they use it on a phone.
2. Get the packages once with `platform.project.packages.v1`. The person is asked. Add a package only when the app cannot do well without it. If a tool says that Node.js or Python is not on this computer, get it with `platform.project.language.v1`; the person is asked.
3. Write whole files with the Files tools. Put the rules and the data in the server, or in `src/db/schema.ts` and files beside it when there is none. Keep the screen thin, and keep `src/mini.js`, `src/mini.d.ts` and `build.mjs` as they are.
4. Write tests for what must not go wrong: importing, counts, totals, a wrong value. Run them with `platform.project.run.v1`, then the type check and the build. Fix what fails and run again.
5. Offer the app's useful work as actions in `manifest.json` and `src/worker.js`, so the agent can use the app too.
6. **Use the app before you hand it over.** Tests do not see a screen.
   - `platform.project.try.v1` opens the built app in a throwaway Mini that holds nothing else. Open its address with `browser.check_url.v1`: it gives a picture, the page's errors and the failed requests.
   - Do the person's main job from start to end with `browser.snapshot.v1`, `browser.click.v1` and `browser.type.v1`, and look at a new picture after each step. Look for text over text, cut words, empty panels, and a button that does nothing. Look at a narrow window too.
   - Run each action once with `platform.project.run.v1`: `mini`, `["app", "call", ".", "<action id>", "<input as JSON>"]`. It runs where Mini will run it, which your own tests do not.
   - Fix, build, and try again.
7. Raise the version for every package you give out. Raise `dataVersion` in `manifest.json` as well when the new version changes the tables, and let the server change them when it starts (`react-web`: a step in `upgrade`). Mini copies the data before each update, and gives the earlier version that copy when the person goes back over a change of `dataVersion`.
8. `mini app check dist` until it is ok, then `mini app pack dist --out <name>-<version>.minipkg`.
9. Tell the person where the file is, which permissions it asks for, and what you tried. Adding it to Mini is their decision: they open the file in Mini and read the review.
