**Let an AI install it.** Copy the prompt below into the current coding agent; it clones, builds, installs for the host and runs the `doctor` self-check.

<details>
<summary>Expand the AI install prompt (Claude Code / Codex / DeepSeek Harness / Antigravity)</summary>

```text
Install Proposal Guard on this machine and run its self-check.

Repository: https://github.com/baiye24/Proposal-Guard
Current host: <Claude Code / Codex / DeepSeek Harness / Antigravity, whichever session this is>

Steps:
1. Clone the repository into a stable directory (for example ~/tools/Proposal-Guard), not a temporary directory.
2. Confirm Node.js is 22 or later, then run npm ci and npm run build.
3. Install for the host:
   Claude Code: node dist/cli.js install --host claude
   Codex: node dist/cli.js install --host codex
   DeepSeek Harness: node dist/cli.js install --host dsh
   Antigravity (on-demand skill mode, hooks disabled globally by default so ordinary sessions stay untouched): node dist/cli.js install --host antigravity
   Add --project to write into the current project and enable project-scoped hooks; add --hooks to enable Antigravity hooks globally.
4. Run node dist/cli.js doctor --host all and report each host's configuration writes, registration and blocking result verbatim.
5. When Codex reports pending trust, list the entries to review and trust under /hooks and wait for my confirmation; after DSH installation, confirm the selected profile's dependencies and bundle were written; Antigravity global installation defaults to on-demand skill mode (`enabled: false` in `hooks.json`)—confirm the plugin is not disabled in config.json and start a new session. Do not touch unrelated configuration.
6. Report the install directory, host, doctor results and the uninstall command.

Constraints: do not substitute simulated configuration for a real installation; keep the original error output and stop if doctor fails.
```

</details>

<div align="center">
  <p>
    <img src="assets/proposal-guard-overview.jpg" alt="Proposal Guard: a cross-host gate for design proposals" width="100%">
  </p>
  <p>
    <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-2ea44f"></a>
    <a href="#install"><img alt="Hosts" src="https://img.shields.io/badge/hosts-Claude%20Code%20%7C%20Codex%20%7C%20DeepSeek%20Harness%20%7C%20Antigravity-111827"></a>
    <a href="docs/workflow.md"><img alt="Workflow" src="https://img.shields.io/badge/workflow-design%20%E2%86%92%20review%20%E2%86%92%20verdict-0ea5e9"></a>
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

Proposal Guard is a design-proposal gate for coding agents, covering Claude Code, Codex, DeepSeek Harness and Antigravity. It binds every key claim to checkable source text and annotations, freezes review inputs, requires two independent reviews over all key claims, and records a structured verdict that decides whether a proposal may proceed to implementation. After implementation it reconciles the Git index against the actual commit, reporting design approval and code delivery separately.

## Contents

- [The problem it solves](#the-problem-it-solves)
- [Workflow](#workflow)
- [Quick start](#quick-start)
- [Install](#install)
- [Commands](#commands)
- [Evidence and verdicts](#evidence-and-verdicts)
- [Limits and known constraints](#limits-and-known-constraints)
- [Repository layout](#repository-layout)
- [Contributing](#contributing)
- [License](#license)

## The problem it solves

- **Claims drift from evidence.** Every evidence item records `fetch_event_id`, a context excerpt and its hash. Every claim states supporting evidence, applicable conditions, limitations and counter-evidence, and each key claim needs an executable falsifier.
- **Reviews contaminate each other.** `review` freezes the design pack, research record and evidence copies. Two reviews each cover all key claims and fill a ten-dimension matrix with judgement and reasons; reviewers may cite only the evidence listed for that claim.
- **Verdicts cannot be checked afterwards.** `verdict` binds a design hash and valid reviews. Implementation proposals then freeze the base commit and staged tree with `verify --final`, and reconcile the actual SHA, parent commit and tree after the host commits, so design approval never implies delivered code.
- **Host enforcement is invisible.** `doctor` sends a live write challenge per host and reports configuration writes, registration and real blocking separately.

## Workflow

| Stage | What happens | Artifacts |
| --- | --- | --- |
| 01 Intercept | Host hooks normalise session, prompt, tool and stop events into a `GateEvent`. Only explicitly bound proposal turns are gated; ordinary turns and ordinary commits keep the host's normal flow. | `state.json`, `ledger.jsonl` |
| 02 Structured design pack | Pick `local`, `comparative` or `literature` depth from the key uncertainties, record prior work and research gaps, then write `sources`, `evidence`, `claims`, `artifacts` and `review_contract`. | `research.json`, `designs/design.yaml` |
| 03 Five-axis calibration | Mark claim strength and evidence ceilings along `relation`, `modality`, `scope`, `temporality` and `numeric`, graded `0–3`, with `null` for not applicable and `unknown` for undecided; evidence roles are `necessary`, `supporting`, `supplementary` and `counter`. | Per-axis quotes and warrants |
| 04 Verdict and progression | `review` freezes inputs and writes review instructions; two reviews return `supported`, `partially_supported`, `insufficient` or `contradicted`; `verdict` records `approved`, `limited`, `revise` or `blocked`. | Review directory, verdict, `review-report` |

Two mechanisms run throughout. The evidence ledger is a hash-chained JSONL record of search, capture, read, review and verdict events. Invalidation propagates stale marks along evidence, claim and artifact relations, so a failed review or stale evidence rolls back the affected claims and work state.

## Quick start

Node.js 22 or later is required. Git is used only for implementation delivery.

```sh
git clone https://github.com/baiye24/Proposal-Guard.git
cd Proposal-Guard
npm ci
npm run build
node dist/cli.js start --kind design
```

1. `start` returns the proposal ID, the `research` path and the design directory. Keep the ID; pass `--proposal <id>` when several proposals coexist.
2. Fill `research.json` according to the key uncertainties. Comparative and literature studies must give `evidence_refs`, `closest_work` and at least two `check_queries` per gap, then run `advance --to design` to validate the research record.
3. Write `designs/design.yaml` and run `review`. The review directory contains `review-instructions.md`, which documents the review JSON fields, alongside frozen material copies and hashes.
4. Two reviewers write their review JSON, then `verdict` records the design decision. A design-only proposal ends here; an implementation proposal continues with implementation, staging and `verify --final`.
5. Use `review-report` to export materials, assessments and dispositions as JSON, and `archive` for completed proposals.

Inside a host session, an independent message opts the current turn into the flow:

| Goal | Send |
| --- | --- |
| Start a design proposal | `proposal-guard: start design` |
| Start an implementation proposal | `proposal-guard: start implementation` |
| Attach an existing proposal | `proposal-guard: attach <id>` |
| Resume the proposal turn | `proposal-guard: continue` |

A plain prompt returns to the ordinary turn. The `Stop` event applies only to a bound proposal turn; when continuation rounds run out the turn shows as incomplete, and the structured verdict remains authoritative.

## Install

Build from the source checkout:

```sh
npm ci
npm run build
```

Then install per host. The default writes user-level configuration; add `--project` to write at the current worktree root:

```sh
node dist/cli.js install --host claude
node dist/cli.js install --host codex
node dist/cli.js install --host dsh
node dist/cli.js install --host antigravity
node dist/cli.js doctor --host all
```

| Host | Global | Project |
| --- | --- | --- |
| Claude Code | Claude user settings | `.claude/settings.json` at the worktree root |
| Codex | Local marketplace and plugin | `.codex/hooks.json` at the worktree root |
| DeepSeek Harness | Profile selected by `--profile`, `DSH_PROFILE`, then `desktop` | Project installation skips the DSH user profile |
| Antigravity | Native plugin under `~/.gemini/config/plugins/proposal-guard/` (on-demand skill mode with hooks disabled by default; pass `--hooks` to enable globally) | Native plugin under `.agents/plugins/proposal-guard/` at the worktree root (project hooks enabled by default; pass `--no-hooks` to disable) |

Codex requires trusting the workspace and reviewing the new hooks through `/hooks`. DSH installation adds the adapter to the selected profile's dependencies and bundle list and links it into `node_modules`; if the plugin cannot read its configuration or start the hook process, it records a diagnostic and lets that tool call proceed. Antigravity installation writes a native plugin bundle (`plugin.json`, `hooks.json`, `skills/proposal-guard/SKILL.md` and `docs/workflow.md`): global installation sets `"enabled": false` in `hooks.json` by default so ordinary sessions spawn zero hook processes and experience zero interference, activating Proposal Guard via the skill and CLI only when explicitly requested; pass `--project` to enable lifecycle hooks for a specific workspace (or `--hooks` globally), matching only file, command and research tools. Set `ANTIGRAVITY_CONFIG_DIR` to override the global config directory.

Results report configuration writes, plugin registration and pending trust separately. Uninstall with the same host and scope flags:

```sh
node dist/cli.js uninstall --host codex
```

Configurations with unknown ownership or user changes are kept. `doctor` uses isolated directories, checks configuration, registration and real blocking for all four hosts, and writes the outcome to `.proposal-guard/health.json`.

## Commands

| Command | Effect |
| --- | --- |
| `start [--kind design\|implementation]` | Start an independent proposal |
| `status [--proposal <id>]` | List proposals or show the current verdict and validity |
| `advance --to design` | Validate research, then enter design |
| `review [--design <path>]` | Validate the proposal and freeze review inputs |
| `verdict --status approved\|limited\|revise\|blocked` | Record a design verdict; `limited` requires `--limitation` |
| `verify --final [--scope <text>]` | Reconcile the staged Git tree and freeze the base for implementation |
| `complete` | Reconcile the actual commit when no post-tool event is available |
| `review-report` | Export materials, reviews and dispositions as JSON |
| `reset --confirm --reason <text>` | Reopen with a new review batch |
| `pause`, `resume`, `cancel --reason <text>` | Pause, resume or end the active proposal |
| `archive --proposal <id>` | Archive a terminal proposal while keeping its material |
| `recover --proposal <id>` | Rebuild proposal state from the verified ledger |
| `evidence fetch --url <url>` | Capture a source response with retrieval provenance |
| `evidence import --file <file> --url <url>` | Import material relative to the calling directory |
| `evidence read --fetch-id <id> --reader-id <id> --session-id <id>` | Deliver full text and log its byte range |

## Evidence and verdicts

Choose research depth by problem size. `local` can cite project source, tests or interface material; `comparative` compares at least two distinct existing works; `literature` also cites one checkable full-text source and grades every work `high`, `medium` or `low`. Each gap states whether the judgement comes from the authors or from inference, and gives overlap, difference and positioning.

Process states are `observed`, `artifact_verified`, `declared` and `unavailable`. `observed` means the host did run the search or skill call; `artifact_verified` means the saved material's hash matches the declared process type. Neither substitutes for the other.

Verdict semantics:

| Verdict | Meaning |
| --- | --- |
| `approved` | Evidence and reviews cover all key claims; implementation may proceed |
| `limited` | Holds within a stated boundary and must record its limitation; external evidence is checked separately |
| `revise` | The design or evidence needs revision before another review |
| `blocked` | A key claim lacks evidence or the reviews failed |

A completed design decision moves a design-only proposal to `completed`. An implementation proposal implements and stages the intended files, runs `verify --final` to freeze the base commit and index tree, then reconciles the actual SHA, parent and tree after the host commits; use `complete` when no post-tool event arrives. A receipt proves the commit tree matches the reconciled staged tree; engineering review still decides whether the code implements the design.

## Limits and known constraints

- `doctor` verifies only the observed host write paths and live challenges; it cannot prove every host session has the gate enabled.
- The DSH adapter records a diagnostic and lets a tool call proceed when its configuration is unreadable or the hook process fails to start, so that call is not checked.
- The five axes locate over-claiming. Source quality, reviewer isolation and statistical calibration need external evidence; passing tests and valid fields do not prove the argument.
- `reset --confirm` expresses operator intent, which the CLI cannot attest.
- Ordinary commits and unbound sessions are not intercepted; installation and uninstall touch only changes with clear ownership.

## Repository layout

```text
src/core       Event normalisation, gate decisions, state machine, ledger and invalidation
src/install    Installers, configuration merging and probes for all four hosts
src/review     Design-pack validation, review freezing and verdicts
hosts/dsh      DeepSeek Harness adapter
skills/        proposal-guard Agent Skill
docs/          Design notes, workflow and review outcomes
```

## Contributing

- Run `npm run build` and `npm test` after changes, and keep the worktree clean before submitting.
- New host adapters need event-signature, intercept and pass-through cases in `src/tests`.
- Keep the Chinese and English pages in sync, with matching section order.
- Report problems and improvements through GitHub Issues or Pull Requests.

## License

MIT, see [LICENSE](LICENSE). [中文](README.md)
