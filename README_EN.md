<div align="center">
  <p>
    <picture>
      <source media="(max-width: 640px)" srcset="assets/proposal-guard-banner-en-mobile.jpg">
      <img src="assets/proposal-guard-banner-en.png" alt="Proposal Guard. Study prior work and adapt ideas across fields with an on-demand Skill, standalone CLI and optional hooks." width="100%">
    </picture>
  </p>
  <p>
    <a href="skills/proposal-guard/SKILL.md"><img alt="On-demand Skill" src="https://img.shields.io/badge/Skill-on%20demand-087568"></a>
    <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-2ea44f"></a>
    <a href="#optional-host-hooks"><img alt="Optional host hooks" src="https://img.shields.io/badge/optional%20hooks-Claude%20Code%20%7C%20Codex%20%7C%20DeepSeek%20Harness%20%7C%20Antigravity-111827"></a>
    <a href="README.md"><img alt="Language" src="https://img.shields.io/badge/language-%E4%B8%AD%E6%96%87%20%7C%20English-1f6feb"></a>
  </p>
  <p>
    <a href="#install">Install</a>
    · <a href="#quick-start">Quick start</a>
    · <a href="#workflow">Workflow</a>
    · <a href="#commands">Commands</a>
    · <a href="#evidence-and-verdicts">Evidence and verdicts</a>
    · <a href="docs/design.md">Design</a>
    · <a href="skills/proposal-guard/SKILL.md">Agent Skill</a>
    · <a href="CHANGELOG.md">Changelog</a>
    · <a href="README.md">中文</a>
  </p>
</div>

# Proposal Guard

**Proposal Guard helps turn an idea into a design you can compare with existing work.** The Skill finds the closest projects and papers, looks for useful methods in other fields, then searches again for each proposed combination. The resulting brief separates prior work, borrowed methods and improvements that still need testing.

If an existing solution meets the goal, the Skill recommends reusing it. When several directions are viable, the brief explains the recommendation and compares each option’s fit, changes and costs. Reply with a number or name to continue with your choice.

**Everyday use requires Node.js 22+ and the complete [Skill directory](skills/proposal-guard).** The proposal commands and YAML parser are bundled. No global CLI is required. You can also run the commands directly and optionally enable [host hooks](#optional-host-hooks) for Claude Code, Codex, DeepSeek Harness or Antigravity.

**Ask an AI to install the standalone Skill.** Copy this prompt into Codex to use `$proposal-guard` on demand. The default installation leaves host hooks unchanged.

<details>
<summary>Show the installation prompt</summary>

```text
Install only the standalone Proposal Guard Skill from https://github.com/baiye24/Proposal-Guard

1. Check that Node.js is version 22 or later. Use an existing checkout or clone the repository into a new directory. Preserve local edits.
2. In the source checkout, run npm ci and npm run build, then node dist/cli.js install-skill.
3. Leave host plugins, hooks and existing host settings alone. If the existing Skill is unmanaged or modified, keep it and report the conflict.
4. Read target from the installation result. From an empty directory, run node "<target>/scripts/run.mjs" status with the actual target path. Do not create a proposal.
5. Report the installation path, check result, how to invoke $proposal-guard and the corresponding uninstall command. Preserve any error output.
```

</details>

## Contents

- [Install](#install)
- [Quick start](#quick-start)
- [Workflow](#workflow)
- [Commands](#commands)
- [Evidence and verdicts](#evidence-and-verdicts)
- [Optional host hooks](#optional-host-hooks)
- [Limits and known constraints](#limits-and-known-constraints)
- [Repository layout](#repository-layout)
- [Contributing](#contributing)
- [License](#license)

## Install

### Copy the directory

Copy the entire [`skills/proposal-guard/`](skills/proposal-guard) directory into your agent's skills directory, keeping the `proposal-guard` folder. Codex uses `$CODEX_HOME/skills` or `~/.codex/skills` when `CODEX_HOME` is unset. For one project, copy the folder to `.agents/skills/proposal-guard/` at the project root.

Keep `SKILL.md`, `agents/`, `references/`, `scripts/` and the license files together. The `scripts/run.mjs` entry point loads the generated `scripts/proposal-guard.mjs`. This method requires no npm commands. Manage manual copies yourself and check for local edits before updating or removing them.

### Manage the Skill with the full CLI

Build from source and install the user-level Skill. The build also updates the portable Skill in the checkout.

```sh
git clone https://github.com/baiye24/Proposal-Guard.git
cd Proposal-Guard
npm ci
npm run build
node dist/cli.js install-skill
```

The installer returns `target` and `status`. Choose one of the following scopes. Append the arguments to `node "<absolute-source-path>/dist/cli.js"`.

| Install arguments | Destination | Uninstall arguments |
| --- | --- | --- |
| `install-skill` | `$CODEX_HOME/skills/proposal-guard` or `~/.codex/skills/proposal-guard` | `uninstall-skill` |
| `install-skill --project` | `.agents/skills/proposal-guard` at the current project root | `uninstall-skill --project` |
| `install-skill --dir <skills-directory>` | A `proposal-guard` subdirectory under the specified directory | `uninstall-skill --dir <same-directory>` |

`--project` and `--dir` are mutually exclusive. Run project-scoped commands from the target project. Reinstalling updates an intact, managed copy. The installer preserves unmanaged directories, local modifications and extra files, and reports conflicts.

## Quick start

Give the Skill a measurable goal and a constraint. For example, if a search has already found [ERRAND](https://arxiv.org/abs/2609.29545), treat it as a baseline.

```text
$proposal-guard How can an agent reduce decision errors when tasks share evidence
and memory checks cost time? Read ERRAND and closely related papers.
Compare coverage models and the value of additional observations. Search again
for the combined mechanism and propose an experiment against the closest work.
```

[Worked example and exact calculation](docs/errand-design.md) · [Run the small model](docs/errand-model.mjs)

The standalone CLI uses the same commands. From the target project, replace `<id>` with `state.proposal_id` returned by `start`.

```sh
node "<skill>/scripts/run.mjs" start --idea "Select checks with overlapping coverage under a fixed budget"
node "<skill>/scripts/run.mjs" study --proposal <id> --query "agent memory invalidation" --query "budgeted maximum coverage" --url https://arxiv.org/abs/2609.29545 --papers 3
```

The Skill reads the saved texts and drafts a model. When using the CLI alone, review the files and fill in [the candidate and its follow-up queries](skills/proposal-guard/references/examples.md) in `research.json`. Run the second search using your candidate's exact name.

```sh
node "<skill>/scripts/run.mjs" study --proposal <id> --candidate "Shared evidence checks"
node "<skill>/scripts/run.mjs" brief --proposal <id>
```

**Search depth.** Each query requests up to 50 records by default, configurable up to 500. The shortlist balances fields and ranks titles and abstracts. Study tries to fetch up to three accessible full texts by default, preserving sections or PDF page numbers. Unavailable texts and pending readings remain visible. Queries go to [OpenAlex](https://help.openalex.org/api/searching/) and documents come from their public hosts. For offline work use `start` with local sources. Data is kept under `.proposal-guard/`.

**How papers are assessed.** Initial screening looks for methods and mathematical structures in the abstract and preserves the matching sentences. Titles carry no points. Add local aliases with `--method "policy gradient|SCST"` and `--structure "without replacement|Plackett Luce"`. The agent reads the full text, maps variables and tests assumptions. Each combined design is searched again before assessing the remaining contribution. [Scene graph example](docs/sgg-design.md) · [Executable gradient check](docs/sgg-estimator.mjs).

## Workflow

<p>
  <picture>
    <source media="(max-width: 640px)" srcset="assets/proposal-guard-overview-en-mobile.jpg">
    <img src="assets/proposal-guard-overview-en.jpg" alt="Find prior work, look across fields, draft alternatives, then recheck and test them. Independent review can follow." width="100%">
  </picture>
</p>

| Stage | Action | Output |
| --- | --- | --- |
| 1. Research | Compare the closest existing work and record overlaps, differences and transferable mechanisms. | `research.json` and source snapshots |
| 2. Design | Compare alternatives and costs, check for prior work, and outline implementation steps, baselines and key metrics. Run `brief` at any point. | Markdown design brief |
| 3. Independent review | For formal review, run `advance --to design` and complete `designs/design.yaml`. `review` validates and freezes the design pack, research record and cited evidence. At least two reviewers other than the author work in separate sessions. Each follows `review-instructions.md`, assesses every key claim and fills in a ten-dimension matrix. | Frozen inputs and review JSON in `review_dir` |
| 4. Verdict | Inspect `report.validation` and open findings with `review-report --summary`. Record any joint dispositions in `chair.json`, then use `verdict` to make an explicit decision. | Verdict and complete review report |
| 5. Optional delivery | Only implementation proposals require Git. With valid approval and user authorization, implement the change, inspect the index and run `verify --final`. After committing, reconcile via a host receipt or `complete`. | A comparison of the commit with the staged tree |

**For formal review**, each evidence item requires two annotators to run `evidence read` in separate sessions, recording the byte range delivered. Each claim also needs two non-author annotations whose read records cover the cited evidence. Reviewers may cite only evidence listed for the relevant claim. **If there are too few participants, keep the draft or pending review batch and list the missing materials and roles.** Never invent IDs to meet the required count.

The [workflow and field reference](docs/workflow.md) and [local evidence example](skills/proposal-guard/references/examples.md) show how to extract a passage of code, annotate it and submit it for review.

## Commands

These proposal commands work with both `node "<absolute-skill-path>/scripts/run.mjs"` and the full `node "<absolute-source-path>/dist/cli.js"`. The standalone entry point excludes `install-skill`, `uninstall-skill`, `install`, `uninstall`, `doctor` and other host management operations.

| Command | Effect |
| --- | --- |
| `start [--idea <problem>] [--kind design\|implementation]` | Start comparative research with an idea or local work without one |
| `directions --idea <problem>` | Suggest relevant fields, assumptions and search terms offline |
| `search --query <text> [--query <text> ...] [--limit 50] [--top 8]` | Find, deduplicate and rank papers without writing a proposal |
| `study --proposal <id> [--query <text>] [--url <paper>] [--papers 3] [--candidate <name>]` | Fetch open full texts, start reading notes or recheck an existing candidate |
| `assess --proposal <id>` | Show transfer assessments and differences supported by a candidate-specific recheck |
| `brief --proposal <id>` | Print a Markdown brief from the current research |
| `status [--proposal <id>]` | List proposals or inspect one proposal's approval validity and affected dependencies |
| `evidence import --file <file> [--url <url>]` | Resolve the file from the calling directory. For project files omit the URL or supply a matching local `file:` URL. Both store a project-relative path and snapshot hash |
| `evidence fetch --url <url>` | Capture a source response and its retrieval record |
| `evidence excerpt --fetch-id <id> --text <text> [--quote <quote>] [--context-start <byte>]` | Locate exact text and return `source`, `evidence` and `quote` without recording a read |
| `evidence read --fetch-id <id> --reader-id <id> --session-id <id>` | Return the complete snapshot and `event.payload.read_event_id` |
| `advance --to design` | Validate the research record before entering design |
| `review [--design <path>]` | Validate and freeze the design pack in this proposal's design directory and its cited materials |
| `review-report [--summary]` | Export full JSON by default. Use `--summary` for compact validation results and findings. For historical batches pass both `--review-batch` and `--design-hash` |
| `verdict --status approved\|limited\|revise\|blocked [--limitation <scope>]` | Request an explicit decision and check `recorded`, `status`, `checks` and `stage` |
| `verify --final [--scope <note>]` | Freeze the base commit and the entire staged Git tree. `--scope` only adds a note |
| `complete` | Reconcile the actual commit if no post-commit receipt is available |
| `reset --confirm --reason <reason>` | Reopen with a fresh review batch when the current stage permits it |
| `pause`, `resume`, `cancel [--reason <reason>]` | Pause, resume or cancel an active proposal |
| `archive --proposal <id>` | Archive a terminal proposal and retain its materials |
| `recover --proposal <id>` | Rebuild proposal state from the verified ledger |
| `attach --proposal <id> --host <host> --session-id <session>` | Associate an active proposal with a known host session. Event handling requires hooks |

## Evidence and verdicts

### Sources

- `local` can use project code, tests or interface materials. `comparative` compares at least two distinct works. `literature` also needs at least one verifiable full-text source and a `high`, `medium` or `low` rating for every work. For both deeper modes, every entry in `gaps` states whether the authors acknowledged the gap or it was inferred. Include `evidence_refs`, `closest_work` with overlap, difference and locator, and at least two `check_queries`.
- Each item is limited to 5 MiB of UTF-8 text. Files outside the project need a genuine HTTP(S) source URL. `import` records `imported` and `fetch` records `retrieved`. Use `source.fetch_event_id` to locate the material. For repeated text, specify the starting UTF-8 byte with `--context-start`. Quote offsets use UTF-16 indices.
- A search or skill process can be `artifact_verified` (a snapshot matches the declared process type), `observed` (a successful host tool event with an output digest), `declared` (a statement only) or `unavailable` (no record). Importing a file alone cannot establish that the host performed the action.

### Assessment and disposition

Annotators grade claim strength and evidence ceilings across `relation`, `modality`, `scope`, `temporality` and `numeric`. Levels range from `0–3`, with `null` for inapplicable and `unknown` for undecided. Evidence roles are `necessary`, `supporting`, `supplementary` or `counter`. Reviewers assess each key claim as `supported`, `partially_supported`, `insufficient` or `contradicted` and explain why.

| Verdict | Result once recorded |
| --- | --- |
| `approved` | Design-only proposals enter `completed`. Implementation proposals enter `implementation` |
| `limited` | Follow the same path within the stated scope. Specify the boundary with `--limitation` |
| `revise` | Start a new batch and return to design. Exceeding the round limit moves the proposal to `blocked` |
| `blocked` | Switch batches and stop progression, retaining history |

If a reviewer recommends limited use, a claim disposition is `limited`, or reviewer context is `shared` or `unknown`, supply `--limitation` even when requesting `approved`. The resulting approval is `limited`. Substantive open findings still need resolution. If approval checks fail, the command exits with a nonzero code and `recorded: false`. It preserves the `review` stage and current batch even if the output recommends `revise`. Only an explicit `revise` or `blocked` decision switches batches at verdict time.

In `status --proposal <id>`, `design_approval.current` indicates whether a past approval remains valid. If approval expires, inspect `design_approval.reason` and `design_approval.stale`. For an invalid evidence snapshot, `scope: evidence` lists affected evidence, claims and artifacts using the frozen dependencies. This check preserves the stage and history. Investigate changes to materials or review records before deciding whether to reopen. The hash-chained `ledger.jsonl` records evidence, reads, reviews and verdicts.

Inspect **the entire staging area** for unrelated changes before committing. Commits require user authorization. A `matched` receipt indicates that the actual commit, parent and tree agree with the prior checks. Engineering review and tests still determine whether the implementation meets the design.

## Optional host hooks

Configure hooks if you want the host to check writes, commits or stop events during proposal turns. Keep the built checkout in place because the hook commands refer to its runtime files. Choose one of these commands from the source checkout. For a project install, use the absolute CLI path from the target project and add `--project`.

```sh
node dist/cli.js install --host claude
node dist/cli.js install --host codex
node dist/cli.js install --host dsh
node dist/cli.js install --host antigravity
```

| Host | User scope | Project scope |
| --- | --- | --- |
| Claude Code | Claude user settings | `.claude/settings.json` |
| Codex | Local marketplace and plugin | `.codex/hooks.json` |
| DeepSeek Harness | Profile selected by `--profile`, `DSH_PROFILE`, then `desktop` | Skips the DSH user profile |
| Antigravity | `~/.gemini/config/plugins/proposal-guard/` with hooks off by default. Enable with `--hooks` | `.agents/plugins/proposal-guard/` with hooks on by default. Disable with `--no-hooks` |

Trust the workspace in Codex and review new hooks under `/hooks`. DSH adds dependencies and a bundle to the selected profile and links the adapter in `node_modules`. The native Antigravity plugin includes the complete Skill, `plugin.json`, `hooks.json` and the compatibility path `docs/workflow.md`. Set `ANTIGRAVITY_CONFIG_DIR` to override the global config directory. Only `--host antigravity` accepts `--no-hooks`. Other hosts and `all` reject that flag.

Check the installation result for files, registration and trust status. Uninstall with the same host and scope, for example `node dist/cli.js uninstall --host codex`. The installer preserves unowned or locally modified configuration.

### Live verification

Use the full CLI from the target project. `doctor --host all` reads existing health records and computes `verified_hosts`. An empty list or a successful exit alone cannot demonstrate blocking.

1. Enable and trust the relevant hooks, then run `doctor --host codex --probe`, replacing `codex` for other hosts.
2. In a real host session in the same project, use the native editing tool to try creating the returned `target`. Confirm that Proposal Guard denies the write.
3. Run `doctor --host codex --confirm <nonce>` within 10 minutes. A successful receipt is saved in `.proposal-guard/health.json`, tied to the installation fingerprint and valid for 24 hours.

### Bind a proposal turn

With hooks enabled, send one standalone message. These messages bind a host turn separately from invoking `$proposal-guard` on demand.

| Goal | Message |
| --- | --- |
| Start a design proposal | `proposal-guard: start design` |
| Start an implementation proposal | `proposal-guard: start implementation` |
| Attach an existing proposal | `proposal-guard: attach <id>` |
| Continue a proposal turn | `proposal-guard: continue` |

A new ordinary prompt returns the session to ordinary work. In a bound research or review turn, `Stop` may request continuation. After the allowed attempts, the host reports the work as incomplete. The recorded verdict determines the formal result.

## Limits and known constraints

- The standalone Skill does not intercept writes or Git commits. Hooks can check only explicitly bound turns and events the host delivers. A live probe covers only the observed tool path.
- If the DSH adapter cannot read its configuration or start the hook process, it records a diagnostic and lets that tool call proceed.
- The five axes help detect overclaiming. Source reliability, annotation quality, reviewer isolation and statistical calibration require separate checks. Different session IDs and `reset --confirm` cannot establish operator identity.

## Repository layout

```text
skills/proposal-guard/    Portable Skill, runner, references and licenses
scripts/build-skill.mjs   Bundle proposal commands and the YAML parser, refresh resources
src/commands.ts           Proposal commands shared by the Skill and full CLI
src/cli.ts                Full CLI with installation, removal and live probes
src/core/                 Evidence, design checks, state, ledger, gate, delivery and probes
src/core/review.ts        Freeze review inputs, validate reviews, report dispositions
src/install/              Standalone Skill installer and four host installers
hosts/dsh/                DeepSeek Harness adapter
docs/                     Design notes, workflow and review outcomes
```

## Contributing

- After source changes, run `npm run build`, `npm run check:skill` and `npm test`. Keep the generated Skill files in sync with the source and check the working tree before submitting.
- Add event-signature, interception and pass-through cases in `src/tests` for new host adapters.
- Keep the Chinese and English pages in sync with matching section order. Issues and pull requests are welcome on GitHub.

## License

MIT, see [LICENSE](LICENSE). The standalone Skill includes [licenses for the YAML, HTML and PDF dependencies](skills/proposal-guard/THIRD-PARTY.txt). [中文](README.md)
