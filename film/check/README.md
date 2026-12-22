# Is your backlog still true?

The film of the Backlog check, about a minute and a half: a ticket that is open in Jira and finished in the code,
how Claude and a program found it and seven more, and how often such answers are right. Made with the demo-film kit; the earlier film
(`film/film.json`, `film/walk`, `film/local`) is separate and unchanged.

## Make it

Set `REMOTION_BROWSER_EXECUTABLE` (and `REMOTION_COMPOSITOR_DIR` on ARM64 Windows) as for the earlier film. `KIT` is the
kit's folder.

1. `node film/check/build.mjs` puts the numbers into the script (`--silent` adds silent clips, to walk the page before a voice is paid for).
2. `node $KIT/tools/narrate.mjs film/check`, then `node $KIT/tools/music.mjs film/check`.
3. `node film/check/take.mjs` films the page (about two minutes; `--only proof,act` films some beats again).
4. `node $KIT/tools/render.mjs film/check --balance overlay --out <film.mp4>` checks and renders it.

To look at some beats quickly: `bash film/check/look.sh 6 3 out/look.jpg open hunt`. Finished frames:
`bash film/check/stills.sh 6 out/stills.jpg 3,8,12`.

It needs the recorded run (`forge/static/app/src/replay/recorded-run.json`), the measurement
(`tools/audit-eval/held-out.json`) and the private list of demo tickets on this machine (`tools/demo/backlog-seed.mjs`).
`build.mjs` stops when a fact no longer fits the words: a struck quote in the run, a measurement that meets the bar, closing
switched on, or a proof ticket that is not "already done".

## How it is filmed

The page runs on a clock the camera owns. Every output frame moves that clock by one frame's time and takes one picture, so
a slow machine cannot make the film stutter and an action lands on its word. Close-ups are taken at three device pixels per
pixel, not enlarged. The page fills the upper 940 lines; captions and labels have the band under it, so they cover nothing. Which moments of the run are shown is chosen from its events (`windows.mjs`), not by hand.

## What is real, and what is not

| | What | In the film |
|---|---|---|
| Real | The page, the map, the player, the results, the dialog, the issue panel, the menu's window, the gadget, the inbox | The app's own build, driven by a browser |
| Real | The check | One recorded run on Atlassian Forge, 22 December 2026: 21 issues of our Jira project DWB against the public repository xkazm04/dowser, played by the product's own player |
| Real | Every number spoken or shown | Read from the recording and from the held-out measurement; the page's own text is compared with them while filming |
| Real | The quotes and the comment | Quotes of that run; the comment is written by the app's own code when the button is pressed |
| Staged | Jira around the app's surfaces | A stand-in (`stage/`), with the app's core on this machine behind it (`tools/demo/check-stack.mjs`). The comments are added there, not in our Jira |
| Staged | The tickets | Real proposals from Dowser's own history, copied into a Jira project for this film. We knew which were finished; the check did not. The film says where they come from |
| Staged | The start page | Filmed before its recorded check has loaded, so the picture beside the form is the rod and not a finished map |
| Staged | The ticket text in the issue window | The stand-in answers the app's request for it, as Jira would |
| Staged | The inbox card | The app's sample data, labelled on screen |
| Condensed | The check | It took 164 s, 93 s of it two waits for the model. The player skips long waits, and the part of it that the film follows is slowed down, and the label says so |
| Condensed | The button | After the click the film cuts to the recorded run. No second check is started. A check started from the page takes 12 tickets; the recorded one was started with all 21, and a label says both while the run starts |
| Added | Captions, the pointer and its ring, the green ring, the labels, the drawn beats | Drawn over the footage. The pointer is where the browser's was |
| Added | The wall of cards | Drawn, with the run's 21 titles; "Finished" is on the eight the run answered so |
| Added | The green marker | Over the ticket's own words, "name the fields it refused and what to try next" |
| Added | The narrator | An AI voice (ElevenLabs), and the music is generated too |
| Named only | Rovo and Automation | Said and written; the app has both, and no footage of them was filmed |

The recorded run was the third attempt. The first left two tickets unanswered because of a rate limit; the second had a gap
that held the model's own notes, and headlines that were cut. Both faults were fixed in the engine, not in the recording.

The run on screen is not a measurement of accuracy, and the film does not use it as one. The figures in "how often it is
right" are the held-out cases: see `tools/audit-eval/README.md`.
