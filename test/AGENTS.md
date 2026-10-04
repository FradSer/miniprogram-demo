# Test Scope (`test/`)

Tests live here and never beside the source. Each package script runs one area: `resale` runs `node --test ../test/resale/*.test.cjs` and `server` runs `node --test ../test/server/*.test.cjs`. Name a new file so the area glob picks it up.

## Conventions

- Use the built-in `node:test` and `node:assert/strict`. There is no test framework dependency.
- Name each case `Given <state> When <action> Then <expected>`, in Chinese, matching the wording in `docs/IMPLEMENTATION.md`.
- Prefer substitutes to mocks: an in-memory object for the `wx` platform API, `':memory:'` or a temporary directory for SQLite, generated temporary RSA keys, and hand-written WeChat Pay responses. Use real localhost HTTP only in the integration cases that need it, such as `server/pages-integration.test.cjs`, `server/query-http.test.cjs`, and `server/close-http.test.cjs`.
- Register cleanup with `t.after(...)` so no case leaves an open database or a runtime lock behind.
- Write the case so it fails before the fix, run the narrow area first, then the full area.

## Isolation

A test must not read `SCP_DATABASE` or a real key file, must not bind a production port, and must not reach the public network. Temporary paths belong under `os.tmpdir()`.

`index.spec.js` is an upstream automator sample with hardcoded Windows paths. Nothing runs it; leave it alone.

## Reporting

A green suite proves local logic only. When you record a result in `docs/ACCEPTANCE.md`, keep it separate from WeChat or production acceptance.