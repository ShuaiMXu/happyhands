# HappyHands UI 1.2.0-rc.5

This package was built from [613b289](https://github.com/ShuaiMXu/happyhands/commit/613b289d7906e17b20a7a7196faf0112ce620b56). Use Node.js 22.15 or later, npm and an existing Chrome or Edge installation for browser checks. The first installation retrieves the pinned playwright-core dependency. The archive contains no screenshots or project data.

From the directory containing the three downloaded files, verify the checksums and install into a new version directory.

```sh
sha256sum -c SHA256SUMS
npx --yes --package=./happyhands-ui-1.2.0-rc.5.tgz happyhands install --destination ./happyhands-ui-1.2.0-rc.5
node ./happyhands-ui-1.2.0-rc.5/bin/happyhands.mjs --help
```

Use a running local preview to check desktop and mobile layouts. Change the port to match your preview.

```sh
node ./happyhands-ui-1.2.0-rc.5/bin/happyhands.mjs ui --url http://127.0.0.1:3000/
```

For local shadcn component hints, append `--project /path/to/app --component dialog`. The optional `@shadcn/dialog` form can load a trusted project's installed SDK and contact the official registry. Review [usage and scope](https://github.com/ShuaiMXu/happyhands/blob/613b289d7906e17b20a7a7196faf0112ce620b56/docs/lightweight.md) before enabling a lookup. Keep reports and captured images private.
