# Contributor Guide

Directory-specific rules: `resale/AGENTS.md`, `server/AGENTS.md`, `test/AGENTS.md`, `docs/AGENTS.md`, `miniprogram/AGENTS.md`, `cloudfunctions/AGENTS.md`.

## What lives where

| Path | Role |
| --- | --- |
| `resale/` | The product: the WeChat mini program that DevTools compiles. `project.config.json` sets `miniprogramRoot` to `resale/`. Business changes belong here. |
| `server/` | Node.js backend for online mode: login exchange, SQLite inventory, payments, refunds, media. |
| `test/` | Both suites, `test/resale/` and `test/server/`. Tests never sit beside source. |
| `docs/` | Chinese project documentation and the acceptance record. |
| `miniprogram/`, `cloudfunctions/`, `gulpfile.js`, `build/` | Unmodified upstream sample from `wechat-miniprogram/miniprogram-demo`. |

`origin` is the fork `FradSer/miniprogram-demo` and `upstream` is the official repository. Business work stays on `feat/luxury-resale`.

## Setup

```sh
pnpm --dir resale install --frozen-lockfile
pnpm --dir resale build:weui   # copies the lockfile-pinned WeUI dist into resale/miniprogram_npm/
pnpm --dir server install --frozen-lockfile
```

`resale/` and `server/` are separate pnpm projects with their own lockfiles. The root `package.json` is upstream tooling (gulp, eslint, miniprogram-ci) and needs `npm install` at the root; business work does not depend on it.

## Commands

| Task | Command |
| --- | --- |
| Mini program logic tests | `pnpm --dir resale test` |
| Server tests | `pnpm --dir server test` (Node.js 24) |
| WXML and WXSS template check | `pnpm --dir resale check:templates` |
| Start the server | `pnpm --dir server start` (needs `WECHAT_APPID` and `WECHAT_APP_SECRET`) |
| Upstream lint | `npm run lint`, after `npm install` at the root |

ESLint 8 only checks `.js` files, so `server/*.cjs`, `resale/scripts/*.cjs`, and the tests stay outside lint coverage. Match their style by hand.

Running the suites, the template check, and a local server start is safe local work. Fix failures your change causes without asking first. Real payment or refund calls, production deployment, publishing a build through `build/ci.js`, and any use of real credentials need explicit authorization.

## Code conventions

- CommonJS everywhere, `require` and `module.exports`, in `resale/*.js` and `server/*.cjs`. No ESM.
- 2-space indent, no semicolons, inner spaces in object braces, matching `.eslintrc.js` (`semi: never`, `object-curly-spacing: always`, `complexity: 10`).
- User-facing text and error messages are Chinese. Throw `BusinessError` from `resale/services/errors.js` for validation failures.
- Money is an integer number of cents on the client, on the server, and in the database.
- Business rules shared by both modes live in `resale/services/store.js`; `server/service.cjs` requires that same file, so local demo mode and online mode cannot drift apart. Change rules there, not in a page or a route.
- The server decides identity, price, stock, and order state. A client response never overrides it, and a demo order is never a paid order.

## AppID and secrets

`project.config.json` still carries `touristappid`, a placeholder. Configure an AppID you have developer access for in the DevTools UI; do not commit one. Keep `WECHAT_APP_SECRET`, merchant keys, and APIv3 keys on the server environment or in key files outside the repository, and keep them out of the mini program, Git, and chat.

## Evidence

The suites use platform doubles, temporary databases, generated test keys, and localhost HTTP. `check:templates` covers WXML and WXSS syntax only. Neither proves WeChat login, rendering, device behavior, or a real payment flow. Report them as local evidence and keep `docs/ACCEPTANCE.md` accurate about what is still unverified.