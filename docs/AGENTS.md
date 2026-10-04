# Documentation Scope (`docs/`)

Write and maintain these files in Chinese, matching the existing pages and the README. Point at another document with an `@path` reference, for example `@docs/SERVER.md`.

| File | Update it when |
| --- | --- |
| `DEVELOPMENT.md` | Local setup, DevTools import, or the per-page acceptance flow changes. |
| `SERVER.md` | The server implementation, its environment configuration, its routes, or a payment or refund transition changes. |
| `ACCEPTANCE.md` | The status of the original goals changes, together with the evidence for that status. |
| `IMPLEMENTATION.md` | A change set lands. Append one increment section at the end. |

## Rules

- Describe the current implementation, not a plan. Keep superseded steps in `IMPLEMENTATION.md` instead of rewriting them.
- Never present template compilation, a simulated test, or a doubles-based suite as WeChat or production acceptance. Name what is still unverified, such as real login, IDE rendering, device runs, real merchant flows, legal domains, TLS, and deployment.
- Keep counts honest. `DEVELOPMENT.md`, `ACCEPTANCE.md`, and `IMPLEMENTATION.md` quote test and template totals, so update them in the same change when the totals move.
- Do not restate another document. Link to it with `@path` and state the condition under which it matters.
- Record payment, refund, deployment, and external publication results only after they happen and only with authorization.