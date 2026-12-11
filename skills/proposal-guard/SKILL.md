---
name: proposal-guard
description: Organize an explicitly requested evidence-backed design proposal, semantic review, or Proposal Guard delivery. Use for registered proposals or when the user requests a new Proposal Guard review. Routine questions and edits remain outside the workflow.
---

# Proposal Guard

Use the existing Proposal Guard CLI and read the [workflow reference](../../docs/workflow.md) for data shapes and commands. Work from the target project. Keep the proposal ID and use `--proposal` for each operation when multiple proposals are active. On Antigravity, global installation keeps lifecycle hooks disabled by default so ordinary sessions remain untouched; drive the workflow directly through the CLI on demand, or run `install --host antigravity --project` when project-level pre-write and pre-commit hook blocking is desired.

1. Determine whether the user wants a design deliverable or eventual Git delivery. Keep an existing proposal linked to its current ID. Start with `--kind design` for design-only work and use `implementation` when the user has requested code delivery.
2. Use research proportionate to the main uncertainties. Reuse existing local code and evidence. For literature work, use available upstream research results and import useful snapshots. Record what was compared, which facts were observed, and which conclusions remain uncertain. Save the CLI-returned source and read IDs.
3. Write the design in its scoped directory. Pair every load-bearing claim with a source, a concrete reason it supports the claim, applicability conditions, counter-evidence where available, and an observable failure condition. Run `review` to validate the pack and freeze the inputs.
4. Give independent reviewers only the frozen material and use the generated `review-instructions.md`. Keep original opinions. Use the report and chair records to explain dispositions and revise claims when evidence does not support them. Record session independence and source limitations as accurately as the available records allow.
5. Report the structured design verdict. For an implementation proposal, implement the authorized scope, stage the intended change, and run `verify --final` before an authorized commit. Confirm the actual Git tree with the host's receipt or `complete`. Keep host capability, design approval, review of the implementation, and delivery status separate in the user report.
