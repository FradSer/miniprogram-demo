const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createService } = require('../../server/service.cjs')
test('Given 已付款未发货订单 When 所有人申请退款 Then 记录申请且越权拒绝并暂停发货', t => {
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
  assert.throws(
    () =>
      service.execute(buyer, 'requestRefund', {
        id: order.id,
        reason: '不再需要',
      }),
    /已支付/
  )
  service.recordPayment({
    orderId: order.id,
    total: 10000,
    payerId: 'buyer',
    transactionId: 'receipt',
  })
  assert.throws(
    () =>
      service.execute({ id: 'other' }, 'requestRefund', {
        id: order.id,
        reason: '不再需要',
      }),
    /无权/
  )
  const result = service.execute(buyer, 'requestRefund', {
    id: order.id,
    reason: '不再需要',
  })
  assert.equal(result.refund.status, 'requested')
  assert.equal(result.status, 'paid')
  assert.equal(service.execute(null, 'list').length, 0)
  assert.throws(
    () =>
      service.execute(admin, 'shipOrder', {
        id: order.id,
        tracking: 'TRACK-1',
      }),
    /退款/
  )
  const repeated = service.execute(buyer, 'requestRefund', {
    id: order.id,
    reason: '不再需要',
  })
  assert.equal(repeated.refund.id, result.refund.id)
  assert.throws(
    () =>
      service.execute(buyer, 'requestRefund', {
        id: order.id,
        reason: 'x'.repeat(201),
      }),
    /原因/
  )
})
