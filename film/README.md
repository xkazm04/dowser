# The demo film: "Docs that lie, found and fixed"

The Codegeist submission film, 2:33. The method is the registry's live-system demo film
(`ai-registry/knowledge/media-generation/production-ops/live-system-demo-film`) and its kit
(`ai-registry/skills/demo-film`): the voice is measured before anything is recorded, the capture drives the real
product and checks every claim it shows, and the cut is a command.

- **`film.json`** is the script: every line, beat, capture and motion moment. If this page and `film.json` disagree,
  `film.json` wins for the words and this page wins for the boundary.
- **`walk/take.mjs`** is the capture adapter. `--walk` is the dry walk (stills, no holds, spends nothing);
  without it, it is the take, which writes `take/take.mp4` and `take/take.json`.
- **`local/`** holds the film's heroes (`@film/local`): the intro, the problem, how it works, the chapter openers,
  the proof and the closing loop.

## Run of show

| Chapter | Beats | Picture |
|---|---|---|
| Intro | intro | IntroHero: the mark draws, the name, then what it does as it is said |
| The problem | problem, answer | ProblemHero (a README step and a guide line struck through, an empty backlog); the question |
| How it works | how | HowHero: the repository, the skill with its four lenses, the inbox in Jira, and the loop back |
| 01 Docs that lie | scan, card, accept | the Plumbline scan (condensed), the README card and its evidence, Accept and the issue |
| 02 Every project | portfolio | All projects across Dowser, Personas and Plumbline |
| 03 It learns | reject, rule, proof | a Personas reject with a reason, the drafted rule accepted, the campaign's numbers |
| 04 The fix | build, diff | build mode on the accepted Personas card, and its diff |
| Close | vision, end | the loop, the end card |

## What is real, staged or added

| Layer | In the film |
|---|---|
| Real | Every card: the three public repositories' own scans (Dowser, Personas, Plumbline), pushed over the real MCP door from copies of their stores (`tools/demo/seed-story.mjs`). The Forge core and the Custom UI as built from this commit (`tools/demo/stack.mjs`: the real core on node:sqlite, the real UI). The rule offer, drafted by the skill's rule engine from the rejections during the take. The build mode calls (`dowser_work_get`, `dowser_work_report`), made live during the take. The diff: the change build mode made in a Personas worktree (branch `dowser/DW-170`, not committed, not pushed; Personas typecheck, lint and 18 tests pass). |
| Staged | The Jira site is the local stand-in (`tools/demo/story-seed.json`: projects DOW, PER, PLB). The Personas team's decisions are simulated: two earlier rejections and one accept, by a fictional "Maya Chen"; the chapter opener says "a simulated team decides". The ten-scan campaign's team was simulated too; the narration says so. |
| Condensed | The scan terminal: the Plumbline run of 17 Nov 2026 (nine minutes) condensed from its own record; the build terminal condensed from the build's real steps. Each says so on screen. |
| Added by the film | The heroes, the chapter openers, callouts, zooms, the cursor, the end card, the music bed. |

## Commands

Voice: "Dowser narrator (Documentary baritone)", an ElevenLabs designed voice (`uiSCaOoOAIzB9uUt6esm`), with the key
from `ELEVENLABS_API_KEY`.

```sh
K=../ai-registry/skills/demo-film
node $K/tools/narrate.mjs film            # synthesise stale lines, measure all
node $K/tools/music.mjs film --yes        # the bed, after narration (its length follows the holds)
DEMO_SEED=tools/demo/story-seed.json bash tools/demo/restart-stack.sh && node tools/demo/seed-story.mjs
node film/walk/take.mjs                   # the take (exit 1 on any failed check: a diagnostic, not a take)
node $K/tools/check.mjs film --balance overlay
node $K/tools/render.mjs film --balance overlay --out film/out/render/dowser-overlay.mp4
```

On Windows ARM64, Remotion needs `REMOTION_BROWSER_EXECUTABLE` (Playwright's `chrome-headless-shell.exe`) and
`REMOTION_COMPOSITOR_DIR` (an x64 `@remotion/compositor-win32-x64-msvc@4.0.530` installed apart).
