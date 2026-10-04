# Upstream Sample Scope (`cloudfunctions/`)

`ARDemo`, `getServerDataDemo`, `getTempFileURL`, and `login` are demo functions from `wechat-miniprogram/miniprogram-demo`. `project.config.json` points `cloudfunctionRoot` here, so DevTools shows them, but the product does not use cloud functions: its backend is the HTTPS service in `server/`. Do not add business logic here.

Each function has its own `package.json` and `wx-server-sdk` dependency. Upstream installs them through the root `npm run init` and builds them with "Build npm" in DevTools; skip both unless you are syncing upstream.