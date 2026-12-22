# Dowser

**How much of your backlog is still true? Dowser checks your Jira tickets against the code, 12 at a time, and shows the proof.**

Tickets outlive the code they describe. Some were built months ago and nobody closed them. Some describe a bug the code
no longer has. Pick a Jira project and a public repository, and Claude reads the code for each ticket while a live map
shows where it looks. Each ticket gets one of four answers:

| Verdict | What it means |
| --- | --- |
| **Already done** | What the ticket asks for works in the code now |
| **Doesn't match the code** | The ticket describes something the code shows is not so |
| **Still real** | The work is still to do |
| **Can't tell** | The check found no proof either way |

The finished ones come with the lines that prove it. One confirmed click puts that proof on each Jira ticket as a comment
(posted by Dowser, only where you may comment yourself). You can read the comment first; it says how often Dowser was wrong in our
test. A check takes the open tickets nobody has touched for longest, and passes over those checked in the last 30 days while there
are others.
When the backlog is GitHub issues, Dowser only reads them.

Built for **Codegeist 2026** (Apps for Software Teams) on Atlassian Forge. Demo video and installation link:
see the Devpost submission.

## Try it in a few minutes

1. Install **Dowser for Jira** from the installation link in the submission, and open **Apps > Dowser > Backlog check**.
2. On an empty Jira site, keep the suggested example: 12 real tickets from Dowser's own backlog, some already finished,
   checked live against this repository. We picked them for short, readable titles. Or give it any public GitHub repository,
   with a Jira project or the repository's own open GitHub issues as the backlog.
3. Choose **Check the backlog**, watch the map, then open a ticket to read its proof.

If the live check is busy or has used its hourly budget, watch the recorded check on the same page: a real run, played
back and labelled with its date.

After a check, the answer is wherever the ticket is: a panel on the issue, **Check against the code** in the issue's
actions, a dashboard gadget, an Automation action, and the Dowser agent in Rovo ("Is SHOP-12 already done?").

## Why you can believe a verdict

1. **Claude only reads.** It can search the code, list files and open them. No tool it holds writes anything.
2. **A program checks every quote.** Each line Claude quotes is looked up in the file. A quote that is not there is
   struck, and you see it struck.
3. **No proof, no verdict.** "Already done" and "Doesn't match the code" need at least one quote that was found.
   Without one the ticket becomes "Can't tell".
4. **A person decides.** Nothing in Jira changes until you confirm the list. Closing a ticket happens as you, and is
   offered only when the measured rate of wrong "Already done" answers is low enough; otherwise Dowser only comments.

### How often is it right?

We measured it on 84 cases from 17 open-source projects, each a real issue checked before and after its fix. The engine never
saw them while it was tuned, and the pass ran once (22 December 2026, Claude Haiku 5.5).

| | |
| --- | --- |
| Right | 75 of 84 (89%) |
| Unfinished work called "Already done" | 3 of 42 (7%; 95% interval 2.5% to 19%) |
| Finished work it did not recognise | 4 of 42 (10%) |
| Quotes that were not in the file | 0 of 177 |

Our own limit for the second row, set before the test, was 5%. **It was missed, so Dowser does not offer to close tickets**: it
puts the proof on the ticket, and a person decides. Two of the three turned out to be mistakes in our test data; we found that
only by looking into the misses, so the number stays as it ran. The method, every answer and what has to happen before closing
is turned on: [`tools/audit-eval`](tools/audit-eval/README.md).

## Limits, and what leaves your site

- **Public GitHub repositories only.** There is no access to private code.
- **What leaves the site is the repository's name**, sent to GitHub to download the code and, when you choose them, its
  public issues. No Jira text and no user data goes there. Ticket text goes to Claude inside Forge, on Atlassian's side
  (Forge LLMs).
- Because the app calls GitHub, it is not eligible for the "Runs on Atlassian" badge.
- **Budgets.** One check reads 12 tickets by default, 25 at most, and stops at $0.90 of model use. A site runs one check at a time and
  about three full checks an hour: a check of one ticket counts as 1/25 of a full one, a check that never got to the model
  (a mistyped repository, say) as 1/5. One person can start 20 an hour. Atlassian's own hourly limit on model use comes on top
  and can end a check sooner. When a budget is used up, the page says so.
- **Whose checks others see.** You always see your own. Other people see a check only if an administrator of the project or of Jira started it, or if
  it read the repository such a check had set for the project. A site keeps its newest 200 checks.
- Large repositories (over 60 MB to download, or 25 MB of text) are refused with a plain message, not read in part.

## The other half: what should we build next?

A check says which tickets are stale. The Dowser skill finds what the backlog is missing. It runs in Claude Code or
Codex on your machine and reads your repository, Jira tickets and Confluence pages through four questions:

| Lens | The question it asks |
| --- | --- |
| Opportunity | What do users ask for that the code almost supports? |
| UX friction and wellbeing | Where do users struggle, get stuck or get hurt? |
| Doc drift | Which docs no longer tell the truth about the code? |
| Security and CRA | What is unsafe, or would fail the EU Cyber Resilience Act? |

Each answer is a proposal card with quoted evidence, impact, effort and confidence. Your team accepts, rejects, snoozes
or merges it in **Apps > Dowser > Inbox**. An accepted card becomes a Jira issue. A rejected one, with its reason,
teaches the next scan what not to propose again.

```
 your repo ──► Dowser skill in Claude Code / Codex ──► rovo:mcp tools ──► Dowser for Jira
   (local)       4 lenses, verified evidence,           (13 tools)          inbox, map, Learning,
                 per-project memory                                         issue and page panels
        ▲                                                                          │
        └──────────────── verdicts flow back before the next scan ◄────────────────┘
```

To look around without an agent, open the inbox and choose **Load the sample**: a real Dowser scan of this repository.
Accepting a sample card creates a real Jira issue, labelled `dowser-sample`. **Remove sample data** takes the sample away.

## Connect a coding agent (the MCP path)

1. **Enable the tools** (site admin, once). Go to admin.atlassian.com > your organization > **Apps** >
   **Sites** > your site > **Connected apps**, and expand **Dowser**. Then choose **View app details** >
   **Details** > **TOOLS** > **Enable tools**.
2. **Add the server** to your agent:

   ```sh
   # Claude Code (then run /mcp to sign in)
   claude mcp add --transport http dowser https://mcp.atlassian.com/forge/68371a5c-644f-4311-b1c8-8d9582995796
   ```

   ```toml
   # Codex CLI: ~/.codex/config.toml, then `codex mcp login dowser`
   [mcp_servers.dowser]
   url = "https://mcp.atlassian.com/forge/68371a5c-644f-4311-b1c8-8d9582995796"
   ```

3. **Install the skill** (Node.js 22.13 or newer) from a clone of this repository:

   ```sh
   node skill/install.mjs --harness claude     # -> ~/.claude/skills/dowser
   node skill/install.mjs --harness codex      # -> ~/.codex/skills/dowser
   ```

4. Open the agent inside any repository and type `/dowser`. In Codex, say "use the dowser skill". The kept
   proposals land in the Jira inbox. The decisions made there come back on the next scan.

The **Settings** tab's setup checklist counts the tool calls that have reached Dowser, so you can see that the
connection works. Every tool runs as the signed-in person and reads only what that person can see. Details:
[docs/forge-app.md](docs/forge-app.md#connect-an-external-mcp-client).

## Using the skill

```
/dowser                          # sweep the whole project
/dowser goal: self-serve reporting
/dowser area: src/checkout
/dowser build DW-12              # implement one accepted item on a branch (never commits or pushes by itself)
```

- **Two modes.** *Developer* mode is dense, with file and line inline. *Guided* mode uses plain language for
  product people. Dowser asks which one on the first run. Say "switch to guided" or "switch to developer" at any time.
- **A ranked budget.** A scan shows its 16 best cards, each lens's top pick first. The rest wait in reserve and
  are never thrown away.
- **Memory that learns.** Rejected, merged and snoozed items stay suppressed across later scans. After repeated
  rejections for the same reason, Dowser offers a rule. Accepted items become examples for the lens.
- **Earned trust.** Where Dowser's predicted verdicts keep matching yours, it may pre-sort a card into the inbox,
  marked "Pre-checked". Acceptance always stays human.
- **Incremental scans.** The first scan reads the whole project. Later scans read what changed, with a full scan
  every 14 days.
- **Works offline from Jira.** Without the Forge connection, the skill runs on code and docs only and says which
  lenses were partial.
- **Privacy.** `prefs set quotes=omit` pushes a hash of each quoted line instead of its text. See
  [SECURITY.md](SECURITY.md).

Updating: `node skill/install.mjs --check --harness claude` tells you when a newer release tag exists. Then
`git pull` and run the installer again. A `--dev-link` install follows the checkout.

## The skill, measured on itself

Dowser was hardened by scanning itself ten times, with an agent playing the team: deciding every card, building
what it accepted and rating the outcome ([docs/evals/campaign/REPORT.md](docs/evals/campaign/REPORT.md)).

| | Result |
| --- | --- |
| Proposals | 65, and every one was real when checked against the code |
| Verdicts | 58 accepted, 3 snoozed, 2 merged, 2 rejected |
| Outcomes of built items | 48 right, 10 partly, 0 wrong |
| Cost | $51.67 for all ten scans ($3.54 to $6.91 per incremental scan) |

Among the finds were a high-severity XSS advisory in a dependency bundled into the Jira app's UI, and a contract
field silently dropped between the skill and the app while every test on both sides passed. The report also
lists what Dowser could not see: runtime crashes and code structure.

## Status

- Pre-release (0.x). The Forge app runs on Jira and Confluence Cloud.
- The backlog check runs Claude inside Forge and needs no local setup. The skill runs with the model of your own Claude
  Code or Codex CLI.
- Teamwork Graph goals are read only once Atlassian allowlists the app. Until then, the Opportunity lens runs
  without goals and says so.

## Develop

| What | Where |
| --- | --- |
| Agent rules, layout and gates | [AGENTS.md](AGENTS.md) |
| Forge app: modules, data, surfaces | [docs/forge-app.md](docs/forge-app.md) |
| The skill-to-app contract | [docs/contracts/forge-mcp-2.md](docs/contracts/forge-mcp-2.md) |
| Local memory model | [docs/data-model.md](docs/data-model.md) |
| Browser tests | [e2e/README.md](e2e/README.md) |
| Security reports | [SECURITY.md](SECURITY.md) |

Gates: `npm run typecheck` and `npm test`. When `forge/` changes, also run `npm run forge:typecheck`,
`npm run forge:test` and `npm run forge:check-shared`. Run the real Forge core locally with no Jira site:
`npm run local:forge`, then `npm run local:ui`.

## License

[MIT](LICENSE)
