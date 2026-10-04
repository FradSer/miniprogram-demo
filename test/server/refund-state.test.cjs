const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createService } = require('../../server/service.cjs')
test('Given 已付款退款申请 When 管理员处理与可信结果回写 Then 拒绝越权并只在成功后记退款', (t) => {
  const service = createService(
    ':memory:',
    [
      {
        id: 'bag',
        brand: '品牌',
        title: '包',
        price: 10000,
        category: '包袋',
        status: 'available',
      },
    ],
    { salesMode: true }
  )
  t.after(() => service.close())
  const buyer = { id: 'buyer', role: 'customer' },
    admin = { id: 'admin', role: 'admin' }
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver: { name: '测试', phone: '13800138000', address: '测试地址' },
  })
  service.recordPayment({
    orderId: order.id,
    total: 10000,
    payerId: 'buyer',
    transactionId: 'receipt',
  })
  service.execute(buyer, 'requestRefund', { id: order.id, reason: '不再需要' })
  assert.throws(() => service.beginRefund(buyer, order.id), /管理员/)
  const prepared = service.beginRefund(admin, order.id)
  assert.throws(() => service.beginRefund(admin, order.id), /处理中/)
  for (const version of [undefined, null, '1', NaN, -1, 1.5]) {
    assert.throws(
      () =>
        service.recordRefundResult(
          order.id,
          prepared.refund.id,
          { status: 'PROCESSING', platformRefundId: 'platform' },
          version
        ),
      /版本无效/
    )
    assert.equal(service.execute(buyer, 'orders')[0].refund.submitting, true)
  }
  service.recordRefundResult(
    order.id,
    prepared.refund.id,
    {
      status: 'PROCESSING',
      platformRefundId: 'platform',
    },
    service.execute(buyer, 'orders')[0].refund.version
  )
  assert.equal(service.execute(buyer, 'orders')[0].status, 'paid')
  const accepted = service.execute(buyer, 'orders')[0].refund
  assert.throws(() => service.beginRefund(admin, order.id), /已受理/)
  assert.deepEqual(service.execute(buyer, 'orders')[0].refund, accepted)
  assert.throws(
    () =>
      service.execute(admin, 'shipOrder', {
        id: order.id,
        tracking: 'TRACK-1',
      }),
    /退款/
  )
  assert.equal(
    service.execute(buyer, 'requestRefund', {
      id: order.id,
      reason: '不再需要',
    }).refund.id,
    prepared.refund.id
  )
  assert.throws(
    () =>
      service.recordRefundResult(
        order.id,
        prepared.refund.id,
        {
          status: 'SUCCESS',
          platformRefundId: 'wrong',
        },
        service.execute(buyer, 'orders')[0].refund.version
      ),
    /回执/
  )
  service.recordRefundResult(
    order.id,
    prepared.refund.id,
    {
      status: 'SUCCESS',
      platformRefundId: 'platform',
    },
    service.execute(buyer, 'orders')[0].refund.version
  )
  service.recordRefundResult(
    order.id,
    prepared.refund.id,
    {
      status: 'SUCCESS',
      platformRefundId: 'platform',
    },
    service.execute(buyer, 'orders')[0].refund.version
  )
  assert.equal(service.execute(buyer, 'orders')[0].status, 'refunded')
  assert.equal(service.execute(null, 'list').length, 0)
  assert.equal(service.execute(admin, 'list')[0].status, 'offline')
})
test('Given 退款未处理或仍提交 When 查询准备 Then 越权和提交中查询拒绝', (t) => {
  const service = createService(
    ':memory:',
    [
      {
        id: 'bag',
        brand: '品牌',
        title: '包',
        price: 10000,
        category: '包袋',
        status: 'available',
      },
    ],
    { salesMode: true }
  )
  t.after(() => service.close())
  const buyer = { id: 'buyer', role: 'customer' },
    admin = { id: 'admin', role: 'admin' }
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver: { name: '测试', phone: '13800138000', address: '测试地址' },
  })
  service.recordPayment({
    orderId: order.id,
    total: 10000,
    payerId: 'buyer',
    transactionId: 'receipt',
  })
  service.execute(buyer, 'requestRefund', { id: order.id, reason: '不再需要' })
  assert.throws(
    () => service.refundQueryOrder({ id: 'other' }, order.id),
    /无权/
  )
  assert.throws(() => service.refundQueryOrder(buyer, order.id), /尚未处理/)
  const prepared = service.beginRefund(admin, order.id)
  assert.throws(() => service.refundQueryOrder(buyer, order.id), /提交处理中/)
  service.recordRefundResult(
    order.id,
    prepared.refund.id,
    {
      status: 'PROCESSING',
      platformRefundId: 'platform',
    },
    service.execute(buyer, 'orders')[0].refund.version
  )
  assert.equal(
    service.refundQueryOrder(buyer, order.id).refund.platformRefundId,
    'platform'
  )
})

test('Given 查询快照后退款已成功 When 旧查询回写 Then 拒绝覆盖已退款状态', (t) => {
  const service = createService(
    ':memory:',
    [
      {
        id: 'bag',
        brand: '品牌',
        title: '包',
        price: 10000,
        category: '包袋',
        status: 'available',
      },
    ],
    { salesMode: true }
  )
  t.after(() => service.close())
  const buyer = { id: 'buyer' },
    admin = { id: 'admin', role: 'admin' }
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver: { name: '测试', phone: '13800138000', address: '测试地址' },
  })
  service.recordPayment({
    orderId: order.id,
    total: 10000,
    payerId: 'buyer',
    transactionId: 'receipt',
  })
  service.execute(buyer, 'requestRefund', { id: order.id, reason: '不再需要' })
  service.beginRefund(admin, order.id)
  const result = { status: 'PROCESSING', platformRefundId: 'platform' }
  service.recordRefundResult(
    order.id,
    service.execute(buyer, 'orders')[0].refund.id,
    result,
    service.execute(buyer, 'orders')[0].refund.version
  )
  const snapshot = service.refundQueryOrder(buyer, order.id)
  service.recordRefundResult(
    order.id,
    snapshot.refund.id,
    { status: 'SUCCESS', platformRefundId: 'platform' },
    snapshot.refund.version
  )
  assert.throws(
    () =>
      service.recordRefundResult(
        order.id,
        snapshot.refund.id,
        result,
        snapshot.refund.version || 0
      ),
    /状态已变化/
  )
  assert.equal(service.execute(buyer, 'orders')[0].status, 'refunded')
  assert.equal(service.execute(buyer, 'orders')[0].refund.submitting, false)
})
