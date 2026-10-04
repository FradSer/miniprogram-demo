# 拾藏 · 二手奢侈品管理销售小程序

基于 [微信官方 miniprogram-demo](https://github.com/wechat-miniprogram/miniprogram-demo) Fork，使用 [weui-miniprogram](https://github.com/wechat-miniprogram/weui-miniprogram) 组件。GitHub Fork 位于 [FradSer/miniprogram-demo](https://github.com/FradSer/miniprogram-demo)。业务开发分支为 feat/luxury-resale。

## 功能

- 商品搜索、分类、价格排序、详情轮播与点击放大预览、成色与瑕疵档案、收藏。
- 演示下单、单件库存锁定、订单取消、演示发货和收货；销售订单展示并支持复制物流单号。
- 寄卖申请、管理端评估。
- 商品录入、管理员图片上传与实物图片地址、价格和附件编辑、上下架与库存状态筛选。
- 本机演示与联机演示模式；联机业务由服务端鉴权、用户归属检查及 SQLite 事务保护。

## 本地开发

```sh
pnpm --dir resale install --frozen-lockfile
pnpm --dir resale build:weui
pnpm --dir server install --frozen-lockfile
pnpm --dir resale test
pnpm --dir server test
pnpm --dir resale check:templates
```

服务端要求 Node.js 24。check:templates 需要本机微信开发者工具编译器，其他平台可设置 WECHAT_COMPILER_DIR。

微信开发者工具导入仓库根目录，配置自己的有效 AppID。project.config.json 指向 resale/，默认本机模式；resale/config.js 的 apiBaseUrl 配置为自己的 HTTPS 服务后使用联机模式。

## 当前交付边界

默认入口是开发中的演示交易实现，不扣款、不发货。服务端已实现可信支付预下单、验签通知、主动付款查询、查单、关单、关单失败重试、付款后发货约束和启动恢复协调，并通过模拟测试；商户配置文件加载和 CLI 装配已实现并用临时密钥测试；退款申请、管理员提交、结果查询和启动恢复已接入，并通过本地模拟测试；退款补偿和异常处理、真实商户验证、生产商品初始化、合法域名及生产部署尚未完成。可信支付与退款适配器只在服务端设置 SCP_PAYMENT_MODE=sales 并提供商户配置后装配，配置项见 [服务端配置与验证](docs/SERVER.md)。微信登录身份交换已实现并用模拟测试覆盖，未用真实凭证验证。模板编译通过不代表 IDE 页面渲染或真机验收通过。

服务器密钥仅通过服务器环境配置，无需在聊天中发送密钥，不能放入小程序或 Git。开发者工具运行验收仍需有效小程序 AppID。

## 文档

- [导入与开发说明](docs/DEVELOPMENT.md)
- [服务端配置与验证](docs/SERVER.md)
- [原始目标验收状态](docs/ACCEPTANCE.md)
- [实施与验收记录](docs/IMPLEMENTATION.md)
- [贡献者指南](AGENTS.md)

原始官方示例保留在 miniprogram/，上游说明保留在 [docs/UPSTREAM_README.md](docs/UPSTREAM_README.md)。沿用上游 MIT 许可。
