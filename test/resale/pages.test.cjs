const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { createStore } = require('../../resale/services/store')
const seed = require('../../resale/data/products')
const root = path.resolve(__dirname, '../../resale')
test('每个注册页面及WeUI组件均有完整文件', () => {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json')))
  for (const page of app.pages)
    for (const extension of ['js', 'json', 'wxml'])
      assert.ok(fs.existsSync(path.join(root, page + '.' + extension)))
  for (const component of Object.values(app.usingComponents))
    for (const extension of ['js', 'json', 'wxml', 'wxss'])
      assert.ok(fs.existsSync(path.join(root, component + '.' + extension)))
})
test('Given 页面运行时 When 搜索、查看、结算和取消 Then 页面与库存同步', async () => {
  let state
  const store = createStore(
    {
      read: () => state,
      write: v => {
        state = structuredClone(v)
      },
    },
    seed
  )
  global.getApp = () => ({ store })
  global.wx = {
    getStorageSync: () => [],
    setStorageSync() {},
    showToast() {},
    switchTab() {},
    showModal: o => {
      global.modalResult = o.success({ confirm: true })
    },
  }
  function load(name) {
    let definition
    global.Page = value => {
      definition = value
    }
    const file = path.join(root, `pages/${name}/${name}.js`)
    delete require.cache[require.resolve(file)]
    require(file)
    definition.data = structuredClone(definition.data)
    definition.setData = function (value) {
      Object.assign(this.data, value)
    }
    return definition
  }
  const shop = load('shop')
  await shop.onShow()
  assert.equal(shop.data.products.length, 6)
  await shop.search({ detail: { value: 'chanel' } })
  assert.equal(shop.data.products.length, 1)
  const detail = load('detail')
  await detail.onLoad({ id: 'item-1' })
  await detail.onShow()
  assert.equal(detail.data.product.brand, 'CHANEL')
  const checkout = load('checkout')
  await checkout.onLoad({ id: 'item-1' })
  checkout.setData({ name: '测试', phone: '13800138000', address: '测试地址' })
  await checkout.submit()
  const orders = load('orders')
  await orders.onShow()
  assert.equal(orders.data.orders.length, 1)
  await shop.onShow()
  assert.equal(shop.data.products.length, 0)
  await orders.cancel({
    currentTarget: { dataset: { id: orders.data.orders[0].id } },
  })
  await global.modalResult
  await shop.onShow()
  assert.equal(shop.data.products.length, 1)
})
