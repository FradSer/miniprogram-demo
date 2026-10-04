const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createService } = require('../../server/service.cjs')
const { createHttpServer } = require('../../server/http.cjs')
test('Given 本人已发起付款 When 主动查单 Then 可信回执记账且异主不能查询', async (t) => {
  const service = createService(
    ':memory:',
    [
      {
        id: 'bag',
        brand: '品牌',
        title: '包',
        price: 10000,
        status: 'available',
        category: '包袋',
      },
    ],
    { salesMode: true }
  )
  t.after(() => service.close())
  const buyer = { id: 'buyer', role: 'customer' }
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver: { name: '测试', phone: '13800138000', address: '测试地址' },
  })
  service.preparePayment(buyer, order.id)
  service.finishPaymentPreparation(order.id)
  let calls = 0,
    state = 'NOTPAY'
  const server = createHttpServer({
    service,
    authenticate: (token) =>
      token === 'owner' ? buyer : { id: 'other', role: 'admin' },
    queryPayment: async (item) => {
      calls++
      assert.equal(item.id, order.id)
      return state === 'SUCCESS'
        ? {
            state,
            receipt: {
              orderId: item.id,
              total: item.total,
              payerId: buyer.id,
              transactionId: 'receipt',
            },
          }
        : { state }
    },
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
  })
  const query = (token) =>
    fetch(`http://127.0.0.1:${server.address().port}/payment/query`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ orderId: order.id }),
    })
  assert.equal((await query('other')).status, 403)
  assert.equal(calls, 0)
  assert.equal((await query('owner')).status, 200)
  assert.equal(service.execute(buyer, 'orders')[0].status, 'pending')
  assert.equal(service.execute(null, 'list').length, 0)
  state = 'SUCCESS'
  assert.equal((await query('owner')).status, 200)
  assert.equal(service.execute(buyer, 'orders')[0].status, 'paid')
  assert.equal(service.execute(null, 'list').length, 0)
})
