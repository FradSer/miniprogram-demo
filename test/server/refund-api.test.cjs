const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createService } = require('../../server/service.cjs')
const { createHttpServer } = require('../../server/http.cjs')
test('Given 退款申请 When HTTP管理员处理 Then 拒绝普通用户且使用服务端金额记受理', async (t) => {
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
  let calls = 0
  let queryGate, queryStarted
  const token = require('node:crypto').randomBytes(32).toString('hex')
  const server = createHttpServer({
    service,
    authenticate: async (value) => (value === token ? admin : buyer),
    refund: async (prepared) => {
      calls++
      assert.equal(prepared.total, 10000)
      assert.equal(prepared.transactionId, 'receipt')
      return { status: 'PROCESSING', platformRefundId: 'platform' }
    },
    queryRefund: async () => {
      if (queryGate) {
        queryStarted()
        await queryGate
      }
      return { status: 'SUCCESS', platformRefundId: 'platform' }
    },
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    service.close()
  })
  const post = (auth, endpoint = '/refund/process') =>
    fetch(`http://127.0.0.1:${server.address().port}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + auth,
      },
      body: JSON.stringify({ orderId: order.id, total: 1 }),
    })
  assert.equal((await post('buyer-test')).status, 403)
  assert.equal(calls, 0)
  assert.equal((await post(token)).status, 200)
  assert.equal(calls, 1)
  assert.equal(service.execute(buyer, 'orders')[0].refund.status, 'processing')
  assert.equal(service.execute(buyer, 'orders')[0].status, 'paid')
  // An accepted refund cannot be submitted again, even by an administrator.
  assert.equal((await post(token)).status, 400)
  assert.equal(calls, 1)
  // A later successful query wins; an older response cannot overwrite it.
  let releaseQuery
  queryGate = new Promise((resolve) => {
    releaseQuery = resolve
  })
  const queryEntered = new Promise((resolve) => {
    queryStarted = resolve
  })
  const olderQuery = post('buyer-test', '/refund/query')
  await queryEntered
  queryGate = null
  assert.equal((await post(token, '/refund/query')).status, 200)
  releaseQuery()
  assert.equal((await olderQuery).status, 400)
  assert.equal(service.execute(buyer, 'orders')[0].status, 'refunded')
  assert.equal((await post('buyer-test', '/refund/query')).status, 200)
  assert.equal(service.execute(buyer, 'orders')[0].status, 'refunded')
})
