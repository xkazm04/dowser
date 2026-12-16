# Dowser

**Dowser tells a software team what to build next, and shows the evidence.**

AI made code cheap to write. Deciding *what* to write is now the bottleneck, and most backlogs are guesses.
Dowser reads your repository, your Jira tickets and your Confluence pages, and asks four questions:

| Lens | The question it asks |
| --- | --- |
| Opportunity | What do users ask for that the code almost supports? |
| UX friction and wellbeing | Where do users struggle, get stuck or get hurt? |
| Doc drift | Which docs no longer tell the truth about the code? |
| Security and CRA | What is unsafe, or would fail the EU Cyber Resilience Act? |

Each answer is a proposal card: a title, why it matters, **quoted evidence** (code lines, tickets, doc
passages), impact, effort and confidence. Every quote is checked against the source before the card is shown,
and a card whose evidence cannot be found is dropped. Your team accepts, rejects, snoozes or merges each card
in a triage inbox in Jira. An accepted card becomes a Jira issue. A rejected card, with its reason, teaches the
next scan what not to propose again.

Built for **Codegeist 2026** (Apps for Software Teams) on Atlassian Forge. Demo video and installation link:
see the Devpost submission.

## How it works

```
 your repo ──► Dowser skill in Claude Code / Codex ──► rovo:mcp tools ──► Dowser for Jira
   (local)       4 lenses, verified evidence,           (13 tools)          triage inbox, issues,
                 per-project memory                                         evidence panel, Confluence byline
        ▲                                                                          │
        └──────────────── verdicts flow back before the next scan ◄────────────────┘
```

- **The skill** (`skill/`) runs on your machine inside Claude Code or Codex CLI, with the model you already
  use. It never edits the project it scans. Its memory lives in `~/.dowser/`.
- **Dowser for Jira** (`forge/`) is a Forge app with five parts:
  - a `rovo:mcp` server whose tools a coding agent calls: push proposals, pull verdicts, read tickets and pages
    as sources;
  - a Jira triage inbox, an opportunity map and a Learning tab;
  - an evidence panel on every issue Dowser created;
  - a doc-drift byline on Confluence pages;
  - a Rovo agent that lists, explains and decides proposals in chat.
- **The contract** between the two is `docs/contracts/forge-mcp-2.md`.

## Try it in 60 seconds (no local setup)

1. Install **Dowser for Jira** from the installation link in the submission.
2. Open **Apps > Dowser > Inbox** in Jira and choose **Load the sample**. The sample is a real Dowser scan of this
   public repository, not mock data.
3. Triage a few cards: **Accept** creates a Jira issue (labelled `dowser-sample`), **Reject** asks for a reason,
   and **Snooze** takes a date. The keyboard works too (`j`/`k`, then the letters shown on the buttons).
4. Open the created issue and choose **Dowser evidence** from its app actions to see where the card came from.
5. When you are done, choose **Remove sample data**.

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
  marked "machine pre-triaged". Acceptance always stays human.
- **Incremental scans.** The first scan reads the whole project. Later scans read what changed, with a full scan
  every 14 days.
- **Works offline from Jira.** Without the Forge connection, Dowser runs on code and docs only and says which
  lenses were partial.
- **Privacy.** `prefs set quotes=omit` pushes a hash of each quoted line instead of its text. See
  [SECURITY.md](SECURITY.md).

Updating: `node skill/install.mjs --check --harness claude` tells you when a newer release tag exists. Then
`git pull` and run the installer again. A `--dev-link` install follows the checkout.

## Does it work? Dowser on Dowser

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

## Status and limits

- Pre-release (0.x). The Forge app runs on Jira and Confluence Cloud.
- Teamwork Graph goals are read only once Atlassian allowlists the app. Until then, the Opportunity lens runs
  without goals and says so.
- Scanning needs Claude Code or Codex CLI on your machine. Dowser does not run a model on Forge.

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
