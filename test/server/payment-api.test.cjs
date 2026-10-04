const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createService } = require('../../server/service.cjs')
const { createHttpServer } = require('../../server/http.cjs')
const crypto = require('node:crypto')
test('Given 支付接口 When 伪造金额或尝试支付他人订单 Then 金额取库存且越权拒绝', async t => {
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
    other = { id: 'other', role: 'customer' }
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver: { name: '测试', phone: '13800138000', address: '测试地址' },
  })
  const token = crypto.randomBytes(32).toString('hex'),
    otherToken = crypto.randomBytes(32).toString('hex')
  let captured,
    calls = 0
  const server = createHttpServer({
    service,
    authenticate: async value =>
      value === token ? buyer : value === otherToken ? other : null,
    prepay: async value => {
      captured = value
      calls++
      return { package: 'prepay_id=test' }
    },
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    service.close()
  })
  const post = authorization =>
    fetch(`http://127.0.0.1:${server.address().port}/payment/prepay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + authorization,
      },
      body: JSON.stringify({
        orderId: order.id,
        total: 1,
        ownerId: 'attacker',
      }),
    })
  assert.equal((await post(otherToken)).status, 403)
  assert.equal(calls, 0)
  assert.equal((await post(token)).status, 200)
  assert.equal(captured.total, 10000)
  assert.equal(captured.ownerId, 'buyer')
  assert.throws(
    () => service.execute(buyer, 'cancelOrder', { id: order.id }),
    /支付/
  )
})
