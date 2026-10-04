const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createService } = require('../../server/service.cjs')
const { createAuth } = require('../../server/auth.cjs')
const { createHttpServer } = require('../../server/http.cjs')
const { createRemoteStore } = require('../../resale/services/remote')
test('Given 小程序页面和本地HTTP服务 When 下单取消再管理库存 Then 页面数据经真实HTTP同步', async (t) => {
  const service = createService(':memory:', [
    {
      id: 'bag',
      brand: '品牌',
      title: '手袋',
      price: 10000,
      category: '包袋',
      status: 'available',
    },
  ])
  const auth = createAuth({
    filename: ':memory:',
    adminIds: ['admin'],
    exchangeCode: async (code) => ({ openid: code }),
  })
  const server = createHttpServer({
    service,
    authenticate: (token) => auth.authenticate(token),
    login: (code) => auth.login(code),
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    auth.close()
    service.close()
  })
  const base = `http://127.0.0.1:${server.address().port}`
  function platform(identity) {
    return {
      login: (o) => o.success({ code: identity }),
      request: (o) => {
        fetch(base + new URL(o.url).pathname, {
          method: o.method,
          headers: o.header,
          body: JSON.stringify(o.data),
        })
          .then(async (r) =>
            o.success({ statusCode: r.status, data: await r.json() })
          )
          .catch(() => o.fail())
      },
    }
  }
  function load(name, store) {
    global.getApp = () => ({ store, mode: 'server' })
    global.wx = {
      showToast() {},
      switchTab() {},
      showModal: (o) => {
        global.modal = o.success({ confirm: true })
      },
    }
    let page
    global.Page = (value) => (page = value)
    const file = require.resolve(`../../resale/pages/${name}/${name}.js`)
    delete require.cache[file]
    require(file)
    page.data = structuredClone(page.data)
    page.setData = function (value) {
      Object.assign(this.data, value)
    }
    return page
  }
  const customer = createRemoteStore(platform('buyer'), 'https://test.invalid')
  const checkout = load('checkout', customer)
  await checkout.onLoad({ id: 'bag' })
  assert.equal(checkout.data.product.title, '手袋')
  checkout.setData({ name: '测试', phone: '13800138000', address: '测试地址' })
  await checkout.submit()
  const orders = load('orders', customer)
  await orders.onShow()
  assert.equal(orders.data.orders.length, 1)
  orders.cancel({
    currentTarget: { dataset: { id: orders.data.orders[0].id } },
  })
  await global.modal
  assert.equal((await customer.orders())[0].status, 'cancelled')
  assert.equal((await customer.list()).length, 1)
  const admin = createRemoteStore(platform('admin'), 'https://test.invalid')
  const manage = load('manage', admin)
  await manage.onShow()
  assert.equal(manage.data.authorized, true)
  await manage.toggle({ currentTarget: { dataset: { id: 'bag' } } })
  assert.equal((await customer.list()).length, 0)
})

test('Given HTTP已保存寄卖但客户端丢弃响应 When 手动重试 Then 数据库只保存一条申请', async (t) => {
  const service = createService(':memory:', [])
  const actor = { id: 'buyer', role: 'customer' }
  const server = createHttpServer({
    service,
    authenticate: async () => actor,
    login: async () => ({ token: 'local-test-session', role: 'customer' }),
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    service.close()
  })
  const base = `http://127.0.0.1:${server.address().port}`
  let drop = true
  const storage = new Map()
  const platform = {
    getStorageSync: (key) => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
    login: (options) => options.success({ code: 'local-test' }),
    request: (options) => {
      fetch(base + new URL(options.url).pathname, {
        method: 'POST',
        headers: options.header,
        body: JSON.stringify(options.data),
      })
        .then(async (response) => {
          const data = await response.json()
          if (options.data.action === 'submitConsignment' && drop) {
            drop = false
            options.fail()
            return
          }
          options.success({ statusCode: response.status, data })
        })
        .catch(() => options.fail())
    },
  }
  const store = createRemoteStore(platform, 'https://test.invalid')
  const input = {
    brand: '品牌',
    title: '手袋',
    condition: '轻微使用',
    phone: '13800138000',
  }
  await assert.rejects(store.submitConsignment(input), /网络/)
  assert.equal(service.execute(actor, 'consignments').length, 1)
  const saved = service.execute(actor, 'consignments')[0]
  const restartedStore = createRemoteStore(platform, 'https://test.invalid')
  const retried = await restartedStore.submitConsignment(input)
  assert.equal(retried.id, saved.id)
  assert.equal(service.execute(actor, 'consignments').length, 1)
})

test('Given 支付通知尚未到达 When 页面支付成功后主动查单 Then 经远程适配和真实HTTP更新为已付款', async (t) => {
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
  const auth = createAuth({
    filename: ':memory:',
    exchangeCode: async (code) => ({ openid: code }),
  })
  let queries = 0
  const server = createHttpServer({
    service,
    authenticate: (token) => auth.authenticate(token),
    login: (code) => auth.login(code),
    prepay: async () => ({
      package: 'prepay_id=local-test',
      timeStamp: '1',
      nonceStr: 'test',
      signType: 'RSA',
      paySign: 'mock-signature',
    }),
    queryPayment: async (order) => {
      queries++
      return {
        state: 'SUCCESS',
        receipt: {
          orderId: order.id,
          total: order.total,
          payerId: order.ownerId,
          transactionId: 'local-receipt',
        },
      }
    },
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    auth.close()
    service.close()
  })
  const base = `http://127.0.0.1:${server.address().port}`
  const platform = {
    login: (options) => options.success({ code: 'buyer' }),
    request: (options) => {
      fetch(base + new URL(options.url).pathname, {
        method: options.method,
        headers: options.header,
        body: JSON.stringify(options.data),
      })
        .then(async (response) =>
          options.success({
            statusCode: response.status,
            data: await response.json(),
          })
        )
        .catch(() => options.fail({ errMsg: 'local HTTP failed' }))
    },
  }
  const store = createRemoteStore(platform, 'https://local.test')
  const order = await store.placeOrder('bag', {
    name: '测试',
    phone: '13800138000',
    address: '测试地址',
  })
  let page
  global.getApp = () => ({ store, mode: 'server' })
  global.wx = {
    showToast() {},
    requestPayment: (options) => options.success({}),
  }
  global.Page = (definition) => {
    page = definition
  }
  const filename = require.resolve('../../resale/pages/orders/orders.js')
  delete require.cache[filename]
  require(filename)
  page.data = structuredClone(page.data)
  page.setData = (values) => Object.assign(page.data, values)
  await page.onShow()
  assert.equal(page.data.orders[0].status, 'pending')
  await page.pay({ currentTarget: { dataset: { id: order.id } } })
  assert.equal(queries, 1)
  assert.equal(page.data.orders[0].status, 'paid')
  assert.equal(page.data.paying, false)
  assert.equal(service.execute(null, 'list').length, 0)
})
