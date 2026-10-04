const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createService } = require('../../server/service.cjs')
const seed = [
  {
    id: 'bag',
    brand: '品牌',
    title: '包',
    category: '包袋',
    price: 10000,
    status: 'available',
  },
]
const buyer = { id: 'buyer', role: 'customer' },
  receiver = { name: '测试', phone: '13800138000', address: '测试地址' }
test('Given 已发起支付 When 关单成功 Then 取消订单并释放库存，关闭中不能重新预下单', t => {
  const service = createService(':memory:', seed, { salesMode: true })
  t.after(() => service.close())
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver,
  })
  service.preparePayment(buyer, order.id)
  service.finishPaymentPreparation(order.id)
  service.beginPaymentClose(buyer, order.id)
  assert.throws(() => service.beginPaymentClose(buyer, order.id), /正在关闭/)
  assert.throws(() => service.preparePayment(buyer, order.id), /关闭/)
  service.finishPaymentClose(buyer, order.id)
  assert.equal(service.execute(buyer, 'orders')[0].status, 'cancelled')
  assert.equal(service.execute(null, 'list').length, 1)
})
test('Given 关单与付款通知竞争 When 先记录付款 Then 关单结束不取消已付订单或释放库存', t => {
  const service = createService(':memory:', seed, { salesMode: true })
  t.after(() => service.close())
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver,
  })
  service.preparePayment(buyer, order.id)
  service.finishPaymentPreparation(order.id)
  service.beginPaymentClose(buyer, order.id)
  service.recordPayment({
    orderId: order.id,
    total: 10000,
    payerId: buyer.id,
    transactionId: 'receipt',
  })
  assert.throws(() => service.finishPaymentClose(buyer, order.id), /支付/)
  assert.equal(service.execute(null, 'list').length, 0)
})
test('Given 支付请求仍在进行 When 尝试关单 Then 拒绝以免关单后才创建支付', t => {
  const service = createService(':memory:', seed, { salesMode: true })
  t.after(() => service.close())
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver,
  })
  service.preparePayment(buyer, order.id)
  assert.throws(() => service.beginPaymentClose(buyer, order.id), /正在处理/)
})
