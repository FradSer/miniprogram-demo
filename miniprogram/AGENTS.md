# Upstream Sample Scope (`miniprogram/`)

This tree is the unmodified `wechat-miniprogram/miniprogram-demo` sample. The product is in `resale/`; do not add business features here. The upstream explanation is in `docs/UPSTREAM_README.md`.

- `packageSkylineExamples/` is a git submodule pointing at `wechat-miniprogram/awesome-skyline`. Initialize it with `npm run sync` and update it with `npm run pull`. Do not commit submodule churn unless the change to it is intentional.
- `.eslintignore` excludes several vendored files, including large generated assets under `packageAPI/` and `packageChatTool/`. Leave those exclusions alone.
- `gulpfile.js` transforms CSS variables across these WXSS files, and `build/ci.js` uploads this tree with `miniprogram-ci`. `build/ci.js` carries the upstream AppID and publishes a build, so do not run it for this fork.
- Take upstream changes by merging `upstream/master` after `git fetch upstream`, rather than by hand-editing, so the fork's own work stays out of the sample.

The upstream lint flow is `npm install` at the repository root and then `npm run lint`, which checks `.js` files with ESLint 8.