# HappyHands UI 1.2.0-rc.6 for Dot

Run the installer as the account that hosts Dot. Check which directory this installation of Dot actually uses for project or user skills. Choose a new, non-symlink directory ending in `happyhands`. The example below stages a separate copy. It does not switch the active installation.

The installer needs Node.js 22.15 or later, npm, tar and headless Chrome. To use an installed Edge browser, add `msedge` after the destination. The installer uses the locked playwright-core package from the npm cache or registry. No shadcn package or model login is needed.

Run these commands in the directory containing the archive, its manifest, both scripts and the checksum files.

```sh
set -eu
sha256sum -c SHA256SUMS
sha256sum -c DOT-SHA256SUMS
dest="$HOME/.local/share/happyhands/1.2.0-rc.6/skills/happyhands"
node install-dot.mjs "$dest"
```

This installs the exact UI bundle from [53a0bfc](https://github.com/ShuaiMXu/happyhands/commit/53a0bfc0faaa840b2e73b4f954b2c448c1334856) with agent metadata set to `dot`. It refuses an existing destination. A local fixture listens temporarily on the loopback interface. The installer expects an internally scrollable command to pass and an oversized button to fail on the phone only. It verifies all 13 packaged files, the desktop and phone screenshots, the HTML reports and zero model calls. If the check fails, the inactive candidate may remain on disk. Do not switch to it.

## Verify the host separately

Dot needs to discover the skill named `happyhands` at the exact path above or at a confirmed project path used instead. Preserve any previous mapping. Use the host's existing configuration and approval workflow. Have Dot run one read-only UI check against an already running local preview. Keep the JSON summary, source revision, actual loading path and local report path as deployment evidence. Reports may contain private screenshots and should stay on the server. Restore the previous mapping if verification fails. The installer does not register Dot, alter a running service or publish any report.

For a known-good local preview you can independently check the result with the command below. Replace the URL with the actual preview address.

```sh
record="$(mktemp)"
node "$dest/bin/happyhands.mjs" ui --url http://127.0.0.1:3000/ > "$record"
node verify-smoke.mjs "$dest" "$record" checks-passed dot
```

The UI command can exit successfully while reporting a defect or missing evidence. Read its result and inspect the report before accepting a deployment.
