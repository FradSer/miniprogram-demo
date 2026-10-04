const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createService } = require('../../server/service.cjs')
const { recoverPayments } = require('../../server/payment-recovery.cjs')
test('Given 重启遗留支付锁 When 平台确认未付或已关闭 Then 解锁或取消且未知结果保留库存', async (t) => {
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
  const buyer = { id: 'buyer', role: 'customer' }
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver: { name: '测试', phone: '13800138000', address: '测试地址' },
  })
  service.preparePayment(buyer, order.id)
  await recoverPayments(service, async () => {
    throw new Error('offline')
  })
  assert.throws(() => service.preparePayment(buyer, order.id), /正在处理/)
  await recoverPayments(service, async () => ({ state: 'NOTPAY' }))
  service.preparePayment(buyer, order.id)
  service.finishPaymentPreparation(order.id)
  service.beginPaymentClose(buyer, order.id)
  await recoverPayments(service, async () => ({ state: 'CLOSED' }))
  assert.equal(service.execute(buyer, 'orders')[0].status, 'cancelled')
  assert.equal(service.execute(null, 'list').length, 1)
})
test('Given 遗留支付准备锁 When 查单确认付款 Then 记账而不释放商品', async (t) => {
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
  const buyer = { id: 'buyer', role: 'customer' }
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver: { name: '测试', phone: '13800138000', address: '测试地址' },
  })
  service.preparePayment(buyer, order.id)
  const result = await recoverPayments(service, async () => ({
    state: 'SUCCESS',
    receipt: {
      orderId: order.id,
      total: 10000,
      payerId: 'buyer',
      transactionId: 'receipt',
    },
  }))
  assert.equal(result[0].recovered, true)
  const paid = service.execute(buyer, 'orders')[0]
  assert.equal(paid.status, 'paid')
  assert.equal(paid.paymentPreparing, false)
  assert.equal(service.execute(null, 'list').length, 0)
})
test('Given 付款已记账但支付锁未清理 When 重启恢复 Then 保持付款并清除遗留锁', async (t) => {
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
  const buyer = { id: 'buyer', role: 'customer' }
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver: { name: '测试', phone: '13800138000', address: '测试地址' },
  })
  service.preparePayment(buyer, order.id)
  const receipt = {
    orderId: order.id,
    total: 10000,
    payerId: 'buyer',
    transactionId: 'receipt',
  }
  service.recordPayment(receipt)
  for (const state of ['CLOSED', 'NOTPAY']) {
    const failed = await recoverPayments(service, async () => ({ state }))
    assert.equal(failed[0].recovered, false)
    assert.equal(service.execute(buyer, 'orders')[0].paymentPreparing, true)
    assert.equal(service.execute(buyer, 'orders')[0].status, 'paid')
    assert.equal(service.execute(null, 'list').length, 0)
  }
  const results = await recoverPayments(service, async () => ({
    state: 'SUCCESS',
    receipt,
  }))
  assert.equal(results.length, 1)
  assert.equal(results[0].recovered, true)
  assert.equal(service.execute(buyer, 'orders')[0].paymentPreparing, false)
  assert.equal(service.execute(buyer, 'orders')[0].status, 'paid')
})

test('Given 创建付款前中断 When 平台明确不存在 Then 解准备锁但保留支付标记和库存', async (t) => {
  const service = createService(
    ':memory:',
    [
      {
        id: 'bag',
        title: '包',
        brand: '品牌',
        price: 10000,
        category: '包袋',
        status: 'available',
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
  const result = await recoverPayments(service, async () => ({
    state: 'NOT_FOUND',
  }))
  assert.equal(result[0].recovered, true)
  const recovered = service.execute(buyer, 'orders')[0]
  assert.equal(recovered.status, 'pending')
  assert.equal(recovered.paymentPreparing, false)
  assert.equal(recovered.paymentInitiated, true)
  assert.equal(service.execute(null, 'list').length, 0)
  assert.throws(() => service.execute(buyer, 'cancelOrder', { id: order.id }))
  service.beginPaymentClose(buyer, order.id)
  const closing = await recoverPayments(service, async () => ({
    state: 'NOT_FOUND',
  }))
  assert.equal(closing[0].recovered, false)
  assert.equal(service.execute(buyer, 'orders')[0].paymentClosing, true)
  assert.throws(() => service.preparePayment(buyer, order.id))
  assert.throws(() => service.reconcilePaymentState(order.id, 'NOTPAY'))
  service.recordPayment({
    orderId: order.id,
    total: 10000,
    payerId: buyer.id,
    transactionId: 'late-receipt',
  })
  assert.throws(() => service.reconcilePaymentState(order.id, 'NOT_FOUND'))
  assert.equal(service.execute(buyer, 'orders')[0].status, 'paid')
})

test('Given 遗留关单查到未付款 When 重试关单失败或确认成功 Then 保留锁或取消且不能重开原交易', async (t) => {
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
  const buyer = { id: 'buyer', role: 'customer' }
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver: { name: '测试', phone: '13800138000', address: '测试地址' },
  })
  service.preparePayment(buyer, order.id)
  service.finishPaymentPreparation(order.id)
  service.beginPaymentClose(buyer, order.id)
  const query = async () => ({ state: 'NOTPAY' })
  const failed = await recoverPayments(service, query, {
    closePayment: async () => {
      throw new Error('unknown close')
    },
  })
  assert.equal(failed[0].recovered, false)
  assert.equal(service.execute(buyer, 'orders')[0].paymentClosing, true)
  assert.throws(() => service.preparePayment(buyer, order.id))
  let closed
  const result = await recoverPayments(service, query, {
    closePayment: async (item) => {
      closed = item.id
    },
  })
  assert.equal(closed, order.id)
  assert.equal(result[0].recovered, true)
  assert.equal(service.execute(buyer, 'orders')[0].status, 'cancelled')
  assert.equal(service.execute(null, 'list').length, 1)
  assert.throws(() => service.preparePayment(buyer, order.id))
})
