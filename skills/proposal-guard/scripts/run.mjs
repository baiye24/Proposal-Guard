#!/usr/bin/env node
if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error('Proposal Guard requires Node.js 22 or newer.');
  process.exitCode = 1;
} else {
  try {
    const { runProposalCommand } = await import('./proposal-guard.mjs');
    await runProposalCommand();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
