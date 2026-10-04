const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createService } = require('../../server/service.cjs')
const { createHttpServer } = require('../../server/http.cjs')

test('Given 关单响应丢失 When 重试且重复点击 Then 允许重新关单但只运行一个请求', async (t) => {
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
    release,
    entered
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const started = new Promise((resolve) => {
    entered = resolve
  })
  const server = createHttpServer({
    service,
    authenticate: (token) => (token === 'owner' ? buyer : { id: 'other' }),
    closePayment: async () => {
      calls++
      if (calls === 1) throw new Error('response lost')
      entered()
      await gate
    },
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    release()
    await new Promise((resolve) => server.close(resolve))
  })
  const close = (token) =>
    fetch(`http://127.0.0.1:${server.address().port}/payment/close`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ orderId: order.id }),
    })
  assert.equal((await close('owner')).status, 400)
  assert.equal(service.execute(buyer, 'orders')[0].paymentClosing, true)
  assert.equal((await close('other')).status, 403)
  const retry = close('owner')
  const outcome = await Promise.race([
    started.then(() => 'entered'),
    retry.then(() => 'finished'),
  ])
  assert.equal(outcome, 'entered')
  assert.equal((await close('owner')).status, 409)
  assert.equal(calls, 2)
  assert.throws(() => service.preparePayment(buyer, order.id))
  release()
  assert.equal((await retry).status, 200)
  assert.equal(service.execute(buyer, 'orders')[0].status, 'cancelled')
  assert.equal(service.execute(null, 'list').length, 1)
})

test('Given 关单响应未知 When 查单确认关闭或付款 Then 取消或记账且未知状态保持库存', async (t) => {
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
  const make = () => {
    const order = service.execute(buyer, 'placeOrder', {
      productId: 'bag',
      receiver: { name: '测试', phone: '13800138000', address: '测试地址' },
    })
    service.preparePayment(buyer, order.id)
    service.finishPaymentPreparation(order.id)
    return order
  }
  let state = 'NOTPAY',
    queried
  const server = createHttpServer({
    service,
    authenticate: () => buyer,
    closePayment: async () => {
      throw new Error('unknown response')
    },
    queryPayment: async (order) => {
      queried = order.id
      return state === 'SUCCESS'
        ? {
            state,
            receipt: {
              orderId: order.id,
              total: order.total,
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
  const close = (order) =>
    fetch(`http://127.0.0.1:${server.address().port}/payment/close`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer owner',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ orderId: order.id }),
    })
  const first = make()
  assert.equal((await close(first)).status, 400)
  assert.equal(queried, first.id)
  assert.equal(service.execute(null, 'list').length, 0)
  state = 'CLOSED'
  assert.equal((await close(first)).status, 200)
  assert.equal(service.execute(buyer, 'orders')[0].status, 'cancelled')
  const second = make()
  state = 'SUCCESS'
  assert.equal((await close(second)).status, 200)
  assert.equal(
    service.execute(buyer, 'orders').find((o) => o.id === second.id).status,
    'paid'
  )
  assert.equal(
    service.execute(buyer, 'orders').find((o) => o.id === second.id)
      .paymentClosing,
    false
  )
  assert.equal(service.execute(null, 'list').length, 0)
})
