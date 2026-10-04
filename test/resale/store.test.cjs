const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createStore } = require('../../resale/services/store')
const products = [
  {
    id: 'bag',
    title: '经典手袋',
    brand: 'CHANEL',
    category: '包袋',
    price: 1280000,
    status: 'available',
  },
]
function setup() {
  let state
  return createStore(
    {
      read: () => state,
      write: value => {
        state = structuredClone(value)
      },
    },
    products
  )
}
test('Given 在售商品 When 搜索品牌 Then 返回匹配商品', () => {
  assert.equal(setup().list({ query: 'chanel' }).length, 1)
  assert.equal(setup().list({ category: '腕表' }).length, 0)
})
test('Given 单件库存 When 重复下单 Then 第二次拒绝且金额由商品确定', () => {
  const store = setup()
  const order = store.placeOrder('bag', {
    name: '测试用户',
    phone: '13800138000',
    address: '测试地址',
  })
  assert.equal(order.total, 1280000)
  assert.throws(
    () =>
      store.placeOrder('bag', {
        name: '测试用户',
        phone: '13800138000',
        address: '测试地址',
      }),
    /不可购买/
  )
})
test('Given 待确认订单 When 取消 Then 库存释放且可重新下单', () => {
  const store = setup()
  const order = store.placeOrder('bag', {
    name: '测试用户',
    phone: '13800138000',
    address: '测试地址',
  })
  store.cancelOrder(order.id)
  assert.equal(store.list()[0].status, 'available')
  assert.equal(store.orders()[0].status, 'cancelled')
})
test('Given 无效收货信息 When 下单 Then 无订单和库存变更', () => {
  const store = setup()
  assert.throws(() => store.placeOrder('bag', {}), /收货/)
  assert.equal(store.orders().length, 0)
  assert.equal(store.list()[0].status, 'available')
})
test('Given 库存管理 When 录入和下架 Then 商城数据同步且锁定商品不可编辑', () => {
  const store = setup()
  const product = store.saveProduct({
    title: '测试腕表',
    brand: '品牌',
    category: '腕表',
    price: 10000,
    condition: '9新',
  })
  store.setAvailability(product.id, false)
  assert.equal(store.list().find(p => p.id === product.id).status, 'offline')
  store.setAvailability(product.id, true)
  store.placeOrder(product.id, {
    name: '测试用户',
    phone: '13800138000',
    address: '测试地址',
  })
  assert.throws(() => store.saveProduct({ ...product, price: 20000 }), /锁定/)
})
test('Given 寄卖信息 When 提交 Then 保存待评估申请且不直接上架', () => {
  const store = setup()
  store.submitConsignment({
    brand: '品牌',
    title: '手袋',
    condition: '9新',
    phone: '13800138000',
  })
  assert.equal(store.consignments().length, 1)
  assert.equal(store.list().length, 1)
})
test('Given 全空格寄卖信息 When 提交 Then 拒绝且不保存', () => {
  const store = setup()
  assert.throws(
    () =>
      store.submitConsignment({
        brand: ' ',
        title: ' ',
        condition: ' ',
        phone: '13800138000',
      }),
    /填写/
  )
  assert.equal(store.consignments().length, 0)
})
test('Given 待确认订单 When 管理端演示发货并收货 Then 已售库存不可释放且非法跳转拒绝', () => {
  const store = setup()
  const order = store.placeOrder('bag', {
    name: '测试',
    phone: '13800138000',
    address: '测试地址',
  })
  assert.throws(() => store.completeOrder(order.id), /不可收货/)
  assert.throws(() => store.shipOrder(order.id, ''), /物流/)
  store.shipOrder(order.id, 'DEMO-TRACK-001')
  assert.equal(store.orders()[0].status, 'shipped')
  assert.equal(store.list()[0].status, 'sold')
  assert.throws(() => store.cancelOrder(order.id), /不可取消/)
  store.completeOrder(order.id)
  assert.equal(store.orders()[0].status, 'completed')
  assert.throws(() => store.completeOrder(order.id), /不可收货/)
})
test('Given 待评估寄卖 When 记录评估 Then 更新结果且禁止重复处理', () => {
  const store = setup()
  const entry = store.submitConsignment({
    brand: '品牌',
    title: '包',
    condition: '9新',
    phone: '13800138000',
  })
  store.reviewConsignment(entry.id, 'accepted', '建议演示寄卖价 3000 元')
  assert.equal(store.consignments()[0].status, 'accepted')
  assert.throws(
    () => store.reviewConsignment(entry.id, 'rejected', '重复'),
    /已处理/
  )
})
test('Given 非字符串输入 When 写入业务数据 Then 返回校验错误且状态不变', () => {
  const store = setup()
  assert.throws(
    () =>
      store.placeOrder('bag', {
        name: 123,
        phone: '13800138000',
        address: 456,
      }),
    /收货/
  )
  assert.throws(
    () =>
      store.saveProduct({
        brand: 123,
        title: 456,
        category: '包袋',
        price: 100,
      }),
    /填写/
  )
  assert.throws(
    () =>
      store.submitConsignment({
        brand: 123,
        title: '包',
        condition: '9新',
        phone: '13800138000',
      }),
    /填写/
  )
  const entry = store.submitConsignment({
    brand: '品牌',
    title: '包',
    condition: '9新',
    phone: '13800138000',
  })
  assert.throws(
    () => store.reviewConsignment(entry.id, 'accepted', 123),
    /填写/
  )
  assert.equal(store.consignments()[0].status, 'pending')
  assert.equal(store.orders().length, 0)
})
test('Given 实物图片 When 管理端保存商品 Then 保存图片且非法地址被拒绝', () => {
  const store = setup()
  const input = {
    brand: '品牌',
    title: '手袋',
    category: '包袋',
    price: 10000,
    images: [
      'https://images.example.test/front.jpg',
      'https://images.example.test/back.jpg',
    ],
  }
  const product = store.saveProduct(input)
  assert.deepEqual(product.images, input.images)
  assert.equal(product.image, input.images[0])
  assert.throws(
    () =>
      store.saveProduct({
        ...input,
        images: ['http://images.example.test/photo.jpg'],
      }),
    /图片/
  )
  assert.throws(
    () => store.saveProduct({ ...input, images: ['javascript:alert(1)'] }),
    /图片/
  )
})
