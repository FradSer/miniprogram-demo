# Server Scope (`server/`)

Node.js 24 or newer, plain CommonJS `.cjs`, no build step. `pnpm --dir server start` runs `start.cjs`, the only entry point.

## Structure

- `start.cjs` is the composition root. It reads the environment, acquires the runtime lock, opens the database, runs recovery, and only then listens. Keep wiring here, not in `http.cjs`.
- `service.cjs` is the domain layer. It owns the action allowlists and calls into `../resale/services/store` for the rules shared with mini program demo mode.
- `http.cjs` owns routing, authentication, and body limits. `auth.cjs` owns the login exchange and sessions. `media.cjs` owns uploads and reads. Each payment and refund step is one file.
- Modules export `createX(...)` factories built from injected dependencies, which is what lets tests substitute payment adapters and platform responses.

## Invariants

- Business writes commit or roll back inside a `BEGIN IMMEDIATE` transaction. Money is integer cents, and one item allows one active order.
- `actor` comes from the verified token. Never read a role, a user, or an order owner from request JSON, and never add a bookkeeping method such as `recordPayment` to the `/api` allowlist.
- A refund write-back takes the `refund.version` snapshot captured before the network call, then checks and increments it inside the transaction, so a stale result cannot clear a newer submission lock.
- The runtime lock is a SQLite `EXCLUSIVE` transaction on `.runtime-lock.db` beside the database. A second instance on the same canonical path must refuse to start. Never delete a live lock file, and do not rely on the mechanism across hosts or on a network filesystem.
- Sales mode needs all six adapter functions: `query`, `prepay`, `closePayment`, `verifyPayment`, `refund`, `queryRefund`. Keep the startup check that rejects an incomplete adapter before the database and the listener exist.
- Outbound payment requests forbid redirects, cap the network at 10 seconds and the response at 64 KiB, and verify the raw response signature. A notification is verified with RSA-SHA256 inside a five-minute window, decrypted with AES-256-GCM, and then cross-checked against app, merchant, order, payer, amount, and transaction ID.

Read `docs/SERVER.md` before adding an environment variable, a route, or a payment or refund transition. It holds the current contract.

## Secrets

Key files stay outside the repository as regular files owned by the running user with mode 0600, and never as symlinks. The APIv3 key file is exactly 32 bytes without a newline, RSA keys are at least 2048 bits, and the parent directory must be trusted. A configuration failure names the missing setting without printing key material.

## Media limits

Uploads are admin-only PNG or JPEG, at most 2 MB and 16 megapixels. sharp rotates, scales to at most 1600 pixels, and re-encodes to JPEG without metadata. The directory is 0700 and files 0600, with at most four concurrent image operations and 15-second total and idle deadlines. An uploaded photo is publicly readable, so upload customer-facing images only.

## Verify a change

```sh
pnpm --dir server test
```

The suite uses temporary databases, generated test keys, fake WeChat Pay responses, and localhost HTTP, so it is safe to run and to extend, and it never contacts a real merchant. A passing suite is not evidence of a real payment or refund flow; record platform acceptance separately in `docs/`.