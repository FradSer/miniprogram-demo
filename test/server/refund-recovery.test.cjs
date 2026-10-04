const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createService } = require('../../server/service.cjs')
const { recoverRefunds } = require('../../server/refund-recovery.cjs')
test('Given 遗留退款提交锁 When 平台查询成功 Then 可信结果恢复且网络失败保持锁', async (t) => {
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
  service.beginRefund(admin, order.id)
  const failed = await recoverRefunds(service, async () => {
    throw new Error('offline')
  })
  assert.equal(failed[0].recovered, false)
  assert.equal(service.execute(buyer, 'orders')[0].refund.submitting, true)
  const refundId = service.execute(buyer, 'orders')[0].refund.id
  const locked = service.execute(buyer, 'orders')[0].refund
  assert.throws(
    () => service.recoverMissingRefund(order.id, refundId, locked.version - 1),
    /状态已变化/
  )
  assert.equal(service.execute(buyer, 'orders')[0].refund.submitting, true)
  const absent = await recoverRefunds(service, async () => ({
    status: 'NOT_FOUND',
  }))
  assert.equal(absent[0].recovered, true)
  const retriable = service.execute(buyer, 'orders')[0]
  assert.equal(retriable.refund.status, 'requested')
  assert.equal(retriable.refund.submitting, false)
  assert.equal(retriable.refund.id, refundId)
  assert.equal(retriable.status, 'paid')
  assert.equal(service.execute(admin, 'list')[0].status, 'reserved')
  service.beginRefund(admin, order.id)
  await recoverRefunds(service, async () => ({
    status: 'PROCESSING',
    platformRefundId: 'platform',
  }))
  const accepted = service.execute(buyer, 'orders')[0].refund
  const contradiction = await recoverRefunds(service, async () => ({
    status: 'NOT_FOUND',
  }))
  assert.equal(contradiction[0].recovered, false)
  assert.deepEqual(service.execute(buyer, 'orders')[0].refund, accepted)
  const recovered = await recoverRefunds(service, async () => ({
    status: 'SUCCESS',
    platformRefundId: 'platform',
  }))
  assert.equal(recovered[0].recovered, true)
  assert.equal(service.execute(buyer, 'orders')[0].status, 'refunded')
  assert.equal(service.execute(buyer, 'orders')[0].refund.submitting, false)
})
