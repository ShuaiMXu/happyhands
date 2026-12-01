// Path-level `noRepoInstructions` isolation for read-only model sessions (#56 Phase 4).
//
// Coding agent CLIs (such as Claude Code under OAuth without `--bare`, or custom
// CLIs without a project-doc disable flag) walk parent directories from `cwd` to
// auto-load `AGENTS.md`, `CLAUDE.md` or `.cursorrules`. When `.harness/runs`
// lives inside a target checkout, running a read-only diagnosis or visual review
// directly inside `run.directory` exposes it to untrusted repository instructions.
//
// `withIsolatedModelSession` executes the read-only session inside a fresh folder
// under `os.tmpdir()` (outside all repository trees), copies generated session
// artifacts back into `archiveDir` for inspection, and removes the temp directory.

import { cp, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const INSTRUCTION_MARKERS = ['AGENTS.md', 'CLAUDE.md', '.claude', '.cursorrules', '.git'];

export async function hasAncestorRepoInstructions(directory) {
  let current = resolve(directory);
  for (;;) {
    for (const marker of INSTRUCTION_MARKERS) {
      try {
        await stat(join(current, marker));
        return { isolated: false, markerPath: join(current, marker) };
      } catch { /* absent at this level */ }
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return { isolated: true, markerPath: null };
}

export async function withIsolatedModelSession(archiveDir, operation) {
  await mkdir(archiveDir, { recursive: true });
  const isolatedCwd = await mkdtemp(join(tmpdir(), 'hh-readonly-session-'));
  try {
    return await operation(isolatedCwd);
  } finally {
    await cp(isolatedCwd, archiveDir, { recursive: true, force: true }).catch(() => {});
    await rm(isolatedCwd, { recursive: true, force: true }).catch(() => {});
  }
}
