const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createService } = require('../../server/service.cjs')
const seed = [
  {
    id: 'bag',
    brand: '品牌',
    title: '手袋',
    category: '包袋',
    price: 10000,
    status: 'available',
  },
]
const buyer = { id: 'buyer', role: 'customer' },
  admin = { id: 'admin', role: 'admin' }
const receiver = { name: '测试', phone: '13800138000', address: '测试地址' }
test('Given 正式交易模式 When 未支付发货或客户端伪造付款 Then 拒绝', t => {
  const service = createService(':memory:', seed, { salesMode: true })
  t.after(() => service.close())
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver,
  })
  assert.throws(
    () =>
      service.execute(admin, 'shipOrder', {
        id: order.id,
        tracking: 'TRACK-001',
      }),
    /支付/
  )
  assert.throws(
    () => service.execute(buyer, 'recordPayment', { id: order.id }),
    /未知/
  )
})
test('Given 可信付款回执 When 金额不符或重复回调 Then 拒绝金额错误并幂等记账', t => {
  const service = createService(':memory:', seed, { salesMode: true })
  t.after(() => service.close())
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver,
  })
  assert.throws(
    () =>
      service.recordPayment({
        orderId: order.id,
        total: 1,
        transactionId: 'receipt-1',
        payerId: buyer.id,
      }),
    /金额/
  )
  const receipt = {
    orderId: order.id,
    total: 10000,
    transactionId: 'receipt-1',
    payerId: buyer.id,
  }
  service.recordPayment(receipt)
  service.recordPayment(receipt)
  assert.equal(service.execute(buyer, 'orders')[0].status, 'paid')
  assert.throws(
    () => service.execute(buyer, 'cancelOrder', { id: order.id }),
    /退款/
  )
  service.execute(admin, 'shipOrder', { id: order.id, tracking: 'TRACK-001' })
  assert.equal(service.execute(buyer, 'orders')[0].status, 'shipped')
})
test('Given 旧演示订单 When 重启切换销售模式 Then 不允许未经付款发货', t => {
  const fs = require('node:fs'),
    os = require('node:os'),
    path = require('node:path')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-sales-mode-')),
    file = path.join(dir, 'state.db')
  const demo = createService(file, [
    {
      id: 'bag',
      brand: '品牌',
      title: '包',
      category: '包袋',
      price: 10000,
      status: 'available',
    },
  ])
  const order = demo.execute({ id: 'buyer', role: 'customer' }, 'placeOrder', {
    productId: 'bag',
    receiver: { name: '测试', phone: '13800138000', address: '测试地址' },
  })
  demo.close()
  const sales = createService(file, [], { salesMode: true })
  t.after(() => {
    sales.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  assert.throws(
    () =>
      sales.execute({ id: 'admin', role: 'admin' }, 'shipOrder', {
        id: order.id,
        tracking: 'TRACK-1',
      }),
    /演示/
  )
})
test('Given 两个全新销售数据库 When 各自创建首单 Then 商户订单号不同且符合32字符限制', t => {
  const first = createService(':memory:', seed, { salesMode: true })
  const second = createService(':memory:', seed, { salesMode: true })
  t.after(() => {
    first.close()
    second.close()
  })
  const a = first.execute(buyer, 'placeOrder', { productId: 'bag', receiver })
  const b = second.execute(buyer, 'placeOrder', { productId: 'bag', receiver })
  assert.notEqual(a.id, b.id)
  assert.match(a.id, /^[a-f0-9]{32}$/)
  assert.equal(first.execute(buyer, 'orders')[0].id, a.id)
  assert.equal(second.execute(buyer, 'orders')[0].id, b.id)
})
test('Given 已持久化销售订单 When 数据库重启 Then 编号保持且可按原编号付款', t => {
  const fs = require('node:fs'),
    os = require('node:os'),
    path = require('node:path')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-order-id-'))
  const filename = path.join(dir, 'resale.db')
  const initial = createService(filename, seed, { salesMode: true })
  const order = initial.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver,
  })
  initial.close()
  const reopened = createService(filename, [], { salesMode: true })
  t.after(() => {
    reopened.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  assert.equal(reopened.execute(buyer, 'orders')[0].id, order.id)
  reopened.recordPayment({
    orderId: order.id,
    total: 10000,
    payerId: buyer.id,
    transactionId: 'persisted-receipt',
  })
  assert.equal(reopened.execute(buyer, 'orders')[0].status, 'paid')
})
