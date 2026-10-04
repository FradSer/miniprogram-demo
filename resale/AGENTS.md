# Mini Program Scope (`resale/`)

## Layout

`app.js` selects the store once at launch and pages reach it through `getApp().store`. A page is a directory holding `.js`, `.json`, `.wxml`, and an optional `.wxss`, and it must appear in `app.json` `pages`. Register WeUI components in `app.json` `usingComponents` with a `/miniprogram_npm/...` path.

`miniprogram_npm/` is generated. `build:weui` copies the lockfile-pinned `weui-miniprogram` distribution there, so rerun it after a dependency change and never edit those files.

## Two modes

`config.js` decides the mode. An empty `apiBaseUrl` selects the local demo store (`services/store.js`, kept in the `wx` storage key `scp-demo-v1`); an HTTPS address selects `services/remote.js`. Local mode has no identity isolation and no money, therefore:

- Guard every server-only call with `getApp().mode === 'server'` or an `order.mode === 'sales'` check, the way `pages/manage/manage.js` and `pages/orders/orders.js` do. The local store has no payment, refund, or upload method.
- Keep both stores aligned. `services/store.js` is synchronous, `services/remote.js` returns promises, and pages always `await`.
- Favorites live in the `wx` storage key `scp-favorites`. Product photos are HTTPS URLs that an admin enters, at most nine per product.

## Async and retry rules

- A load that can race, such as search or refresh, increments a `requestId` and discards stale responses, as in `pages/shop/shop.js`.
- A `401` triggers at most one re-login and one retry for `/api` reads and business actions. Never retry a network write with an unknown result, and never auto-retry payment, refund, or upload requests.
- `services/remote.js` keeps one consignment request ID per normalized content and persists it under `scp-consignment-attempts-v1:<apiBaseUrl>`. Retry with the stored ID; never mint a new ID for the same content.

## Verify a page change

```sh
pnpm --dir resale test
pnpm --dir resale check:templates
```

`check:templates` runs the WeChat compiler over the WXML and WXSS files listed in `app.json`. It needs the DevTools compiler; set `WECHAT_COMPILER_DIR` for another install location. It is the only syntax check for WXML, so an IDE or device run with a real AppID is still required to prove rendering.