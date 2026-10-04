# 原始目标验收状态

目标：Fork 官方 miniprogram-demo，使用 weui-miniprogram 创建类似红布林的二手奢侈品管理销售小程序。本表记录当前证据，不把模板编译或模拟测试等同于微信运行验收。

| 要求 | 当前状态与证据 | 仍需证明 |
| --- | --- | --- |
| 官方仓库 Fork | GitHub API 已确认 `FradSer/miniprogram-demo` 的父仓库为 `wechat-miniprogram/miniprogram-demo`；origin 指向该 Fork | 业务代码仍在本地，未提交或推送 |
| 使用官方 WeUI | `resale/app.json` 注册 searchbar、cells、cell；`resale/app.wxss` 引入官方样式；锁文件及 `build:weui` 构建通过 | 微信运行时组件展示和交互 |
| 二手奢侈品浏览 | 商城分类、搜索、排序、收藏；详情展示照片、成色、瑕疵、附件及放大预览 | 实际页面布局、字体、图集与缩放手势 |
| 销售流程 | 收货信息、下单、单件库存锁定、订单取消、付款查询、发货及收货已实现 | 真实登录与支付、通知、物流单号和剪贴板操作 |
| 寄卖流程 | 申请、未知结果重试编号、管理员评估及结果展示已实现 | 微信存储持久性、双用户与管理员运行验收 |
| 库存管理 | 商品录入编辑、图片上传、上下架、库存统计与筛选已实现 | 真实身份隔离、商品实物照片、上传和跨设备竞争 |
| 可导入小程序 | `project.config.json` 指向 `resale/`，六页文件齐全；模板编译通过 | 当前仍是 `touristappid`，需有效 AppID 才能完成 IDE 与真机验收 |

## 本地可复现证据

在仓库根目录运行：

```sh
pnpm --dir resale build:weui
pnpm --dir resale test
pnpm --dir resale check:templates
pnpm --dir server test
```

当前小程序逻辑 78/78、服务端 77/77；WXML 九项、WXSS 六项通过。服务端测试使用临时数据库、测试密钥和本机 HTTP，微信平台由替身提供。包含页面到远程适配器、真实本机 HTTP、鉴权、数据库与页面刷新的集成测试；仍不证明真实微信平台行为。

## 下一步验收入口

有效 AppID 已请求但尚未提供，当前不能声称完整微信编译或渲染成功。用户可以直接在开发者工具本地配置 AppID，无需提供 AppSecret 或商户密钥。配置后按 @docs/DEVELOPMENT.md 的六页流程验收，并记录 IDE、真机、跨身份和真实平台结果。

服务端已有支付与退款实现，但仍有异常通知归档、订单超时回收、异常退款处理及持续结果确认等交易运维缺口；详细条件见 @docs/SERVER.md。真实资金操作、生产部署与外部发布需要对应授权。当前尚未执行这些操作，整体目标保持未完成。
