const { test } = require('node:test')
const assert = require('node:assert/strict')
function load(name, store) {
  global.getApp = () => ({ store, mode: 'server' })
  global.wx = { showToast() {}, getStorageSync: () => [], pageScrollTo() {} }
  let page
  global.Page = (p) => (page = p)
  const file = require.resolve(`../../resale/pages/${name}/${name}.js`)
  delete require.cache[file]
  require(file)
  page.data = structuredClone(page.data)
  page.setData = function (value) {
    Object.assign(this.data, value)
  }
  return page
}
test('Given 连续两次搜索 When 旧请求后返回 Then 保留新结果', async () => {
  const pending = []
  const shop = load('shop', {
    list: () => new Promise((resolve) => pending.push(resolve)),
  })
  const first = shop.search({ detail: { value: 'old' } })
  const second = shop.search({ detail: { value: 'new' } })
  pending[1]([{ id: 'new', price: 100, status: 'available' }])
  await second
  pending[0]([{ id: 'old', price: 100, status: 'available' }])
  await first
  assert.equal(shop.data.products[0].id, 'new')
})
test('Given 服务端管理页面 When 普通用户打开 Then 禁止管理且不读取管理数据', async () => {
  let reads = 0
  const manage = load('manage', {
    login: async () => ({ role: 'customer' }),
    list: async () => {
      reads++
      return []
    },
    orders: async () => [],
    consignments: async () => [],
  })
  await manage.onShow()
  assert.equal(manage.data.authorized, false)
  assert.equal(reads, 0)
})
test('Given 网络失败 When 打开商城 Then 提供错误状态且不产生未处理拒绝', async () => {
  const shop = load('shop', {
    list: async () => {
      throw new Error('网络失败')
    },
  })
  await shop.onShow()
  assert.equal(shop.data.error, '网络失败')
})
test('Given 已收藏商品 When 切换收藏视图与价格排序 Then 只显示收藏并按价格排列', async () => {
  const products = [
    { id: 'high', price: 200, status: 'available' },
    { id: 'low', price: 100, status: 'available' },
  ]
  const shop = load('shop', { list: async () => products })
  global.wx.getStorageSync = () => ['low']
  await shop.toggleFavorites()
  assert.deepEqual(
    shop.data.products.map((p) => p.id),
    ['low']
  )
  await shop.toggleFavorites()
  await shop.sort({ detail: { value: '1' } })
  assert.deepEqual(
    shop.data.products.map((p) => p.id),
    ['low', 'high']
  )
})
test('Given 寄卖提交中 When 连续点击 Then 只发出一次请求', async () => {
  let count = 0,
    finish
  const sell = load('sell', {
    submitConsignment: () => {
      count++
      return new Promise((resolve) => (finish = resolve))
    },
    consignments: async () => [],
  })
  sell.setData({
    brand: '品牌',
    title: '包',
    condition: '9新',
    phone: '13800138000',
  })
  const first = sell.submit(),
    second = sell.submit()
  assert.equal(count, 1)
  finish()
  await Promise.all([first, second])
  assert.equal(sell.data.submitting, false)
})
test('Given 管理页选图 When 上传成功 Then 将返回地址加入商品表单并解除上传锁', async () => {
  const manage = load('manage', {
    uploadImage: async (base64) => {
      assert.equal(base64, 'image-data')
      return 'https://example.test/media/photo.jpg'
    },
  })
  global.wx.chooseMedia = (o) =>
    o.success({ tempFiles: [{ size: 100, tempFilePath: '/tmp/photo.png' }] })
  global.wx.getFileSystemManager = () => ({
    readFile: (o) => o.success({ data: 'image-data' }),
  })
  manage.setData({ form: { category: '包袋', imageUrls: '' } })
  await manage.upload()
  assert.equal(
    manage.data['form.imageUrls'],
    'https://example.test/media/photo.jpg'
  )
  assert.equal(manage.data.uploading, false)
})
test('Given 订单支付按钮 When 客户端支付成功 Then 刷新服务端订单并不自行标记已支付', async () => {
  let paidCalls = 0,
    queried = 0
  const orders = load('orders', {
    queryPayment: async (id) => {
      assert.equal(id, 'order')
      queried++
    },
    prepayOrder: async () => ({
      package: 'prepay_id=test',
      timeStamp: '1',
      nonceStr: 'test',
      signType: 'RSA',
      paySign: 'test',
    }),
    orders: async () => [
      { id: 'order', title: '包', total: 10000, status: 'pending' },
    ],
  })
  global.wx.requestPayment = (o) => {
    paidCalls++
    o.success({})
  }
  await orders.pay({ currentTarget: { dataset: { id: 'order' } } })
  assert.equal(paidCalls, 1)
  assert.equal(queried, 1)
  assert.equal(orders.data.orders[0].status, 'pending')
})
test('Given 销售与演示订单 When 展示与确认收货 Then 文案与订单模式一致', async () => {
  const page = load('orders', {
    orders: async () => [
      { id: 'sales', mode: 'sales', status: 'pending', total: 10000 },
      { id: 'demo', mode: 'demo', status: 'pending', total: 10000 },
    ],
  })
  await page.refresh()
  assert.equal(page.data.orders[0].statusText, '待付款')
  assert.equal(page.data.orders[1].statusText, '待确认')
  let modal
  global.wx.showModal = (options) => {
    modal = options
  }
  page.complete({ currentTarget: { dataset: { id: 'sales' } } })
  assert.equal(modal.title, '确认收货')
  assert.ok(!modal.content.includes('演示'))
  await modal.success({ confirm: false })
  page.complete({ currentTarget: { dataset: { id: 'demo' } } })
  assert.equal(modal.title, '确认演示收货')
})
test('Given 订单取消弹窗或请求未完成 When 连续点击 Then 只弹窗一次且只取消一次', async () => {
  let calls = 0,
    finish,
    modal,
    modals = 0
  const page = load('orders', {
    cancelOrder: () => {
      calls++
      return new Promise((resolve) => {
        finish = resolve
      })
    },
    orders: async () => [],
  })
  page.setData({ orders: [{ id: 'order', mode: 'demo', status: 'pending' }] })
  global.wx.showModal = (options) => {
    modals++
    modal = options
  }
  const event = { currentTarget: { dataset: { id: 'order' } } }
  page.cancel(event)
  page.cancel(event)
  assert.equal(modals, 1)
  const request = modal.success({ confirm: true })
  page.cancel(event)
  assert.equal(modals, 1)
  assert.equal(calls, 1)
  finish()
  await request
  assert.equal(page.data.acting, false)
})
test('Given 已付款销售订单与演示订单 When 管理端加载 Then 展示可发货订单且销售确认不称演示', async () => {
  const page = load('manage', {
    login: async () => ({ role: 'admin' }),
    list: async () => [],
    consignments: async () => [],
    orders: async () => [
      { id: 'paid', mode: 'sales', status: 'paid' },
      { id: 'pending', mode: 'sales', status: 'pending' },
      { id: 'demo', mode: 'demo', status: 'pending' },
    ],
  })
  await page.refresh()
  assert.deepEqual(
    page.data.orders.map((order) => order.id),
    ['paid', 'demo']
  )
  let modal
  global.wx.showModal = (options) => {
    modal = options
  }
  page.ship({ currentTarget: { dataset: { id: 'paid' } } })
  assert.equal(modal.title, '确认发货')
  assert.ok(!modal.content.includes('演示'))
})
test('Given 管理端保存商品请求未完成 When 连续点击保存 Then 只录入一次且结束后解锁', async () => {
  let calls = 0,
    finish
  const page = load('manage', {
    saveProduct: () => {
      calls++
      return new Promise((resolve) => {
        finish = resolve
      })
    },
    login: async () => ({ role: 'admin' }),
    list: async () => [],
    orders: async () => [],
    consignments: async () => [],
  })
  page.setData({
    authorized: true,
    form: { brand: '品牌', title: '手袋', category: '包袋', priceYuan: '100' },
  })
  const first = page.save(),
    second = page.save()
  assert.equal(calls, 1)
  assert.equal(page.data.saving, true)
  finish()
  await Promise.all([first, second])
  assert.equal(page.data.saving, false)
})
test('Given 寄卖审核请求等待中 When 连续选择相反评估 Then 只发送第一次且失败后解锁', async () => {
  let calls = 0,
    rejectRequest
  const page = load('manage', {
    reviewConsignment: () => {
      calls++
      return new Promise((resolve, reject) => {
        rejectRequest = reject
      })
    },
  })
  const first = page.review({
    currentTarget: { dataset: { id: 'consignment', status: 'accepted' } },
  })
  const second = page.review({
    currentTarget: { dataset: { id: 'consignment', status: 'rejected' } },
  })
  assert.equal(calls, 1)
  assert.equal(page.data.reviewing, true)
  rejectRequest(new Error('网络失败'))
  await Promise.all([first, second])
  assert.equal(page.data.reviewing, false)
})
test('Given 上下架请求尚未完成 When 连续点击 Then 只修改一次且完成后解锁', async () => {
  let calls = 0,
    finish
  const page = load('manage', {
    login: async () => ({ role: 'admin' }),
    list: async () => [{ id: 'bag', status: 'offline', price: 10000 }],
    orders: async () => [],
    consignments: async () => [],
    setAvailability: () => {
      calls++
      return new Promise((resolve) => {
        finish = resolve
      })
    },
  })
  const event = { currentTarget: { dataset: { id: 'bag' } } }
  const first = page.toggle(event),
    second = page.toggle(event)
  await Promise.resolve()
  assert.equal(calls, 1)
  finish()
  await Promise.all([first, second])
  assert.equal(page.data.toggling, false)
})
test('Given 管理端发货确认打开 When 重复点击并取消 Then 只弹窗一次且取消后解锁', async () => {
  const page = load('manage', {})
  page.setData({ orders: [{ id: 'paid', mode: 'sales', status: 'paid' }] })
  let modal,
    count = 0
  global.wx.showModal = (options) => {
    modal = options
    count++
  }
  const event = { currentTarget: { dataset: { id: 'paid' } } }
  page.ship(event)
  page.ship(event)
  assert.equal(count, 1)
  assert.equal(page.data.shipping, true)
  await modal.success({ confirm: false })
  assert.equal(page.data.shipping, false)
  page.ship(event)
  assert.equal(count, 2)
  modal.fail({ errMsg: 'showModal:fail' })
  assert.equal(page.data.shipping, false)
})
test('Given 已付款订单 When 填写原因连续申请退款 Then 只提交一次且页面保持已付款待处理', async () => {
  let count = 0,
    finish
  const page = load('orders', {
    requestRefund: (id, reason) => {
      assert.equal(id, 'paid')
      assert.equal(reason, '不再需要')
      count++
      return new Promise((resolve) => {
        finish = resolve
      })
    },
    orders: async () => [
      {
        id: 'paid',
        mode: 'sales',
        status: 'paid',
        total: 10000,
        refund: { status: 'requested' },
      },
    ],
  })
  page.setData({ orders: [{ id: 'paid', mode: 'sales', status: 'paid' }] })
  page.refundInput({
    currentTarget: { dataset: { id: 'paid' } },
    detail: { value: '不再需要' },
  })
  assert.equal(page.data['refundReasons.paid'], '不再需要')
  page.setData({ refundReasons: { paid: '不再需要' } })
  const event = { currentTarget: { dataset: { id: 'paid' } } }
  const first = page.requestRefund(event),
    second = page.requestRefund(event)
  assert.equal(count, 1)
  finish()
  await Promise.all([first, second])
  assert.equal(page.data.orders[0].status, 'paid')
  assert.equal(page.data.orders[0].refund.status, 'requested')
  assert.equal(page.data.acting, false)
})
test('Given 已付款订单有待处理退款 When 管理端加载 Then 展示申请原因并从发货区移除', async () => {
  const page = load('manage', {
    login: async () => ({ role: 'admin' }),
    list: async () => [],
    consignments: async () => [],
    orders: async () => [
      {
        id: 'refunding',
        mode: 'sales',
        status: 'paid',
        refund: { id: 'refund', status: 'requested', reason: '不再需要' },
      },
    ],
  })
  await page.refresh()
  assert.equal(page.data.refundOrders.length, 1)
  assert.equal(page.data.refundOrders[0].refund.reason, '不再需要')
  assert.equal(page.data.orders.length, 0)
})
test('Given 管理退款申请 When 确认退款 Then 明示金额且重复点击只请求一次', async () => {
  let count = 0,
    modal
  const page = load('manage', {
    processRefund: async (id) => {
      assert.equal(id, 'paid')
      count++
    },
    login: async () => ({ role: 'admin' }),
    list: async () => [],
    orders: async () => [],
    consignments: async () => [],
  })
  page.setData({
    refundOrders: [
      { id: 'paid', total: 10000, refund: { status: 'requested' } },
    ],
  })
  global.wx.showModal = (options) => {
    modal = options
  }
  const event = { currentTarget: { dataset: { id: 'paid' } } }
  page.processRefund(event)
  page.processRefund(event)
  assert.ok(modal.content.includes('100'))
  assert.ok(modal.content.includes('paid'))
  await modal.success({ confirm: true })
  assert.equal(count, 1)
  assert.equal(page.data.refundBusy, false)
})
test('Given 买家退款处理中 When 查询结果 Then 刷新服务端已退款状态并防重复查询', async () => {
  let calls = 0,
    finish
  const page = load('orders', {
    queryRefund: () => {
      calls++
      return new Promise((resolve) => {
        finish = resolve
      })
    },
    orders: async () => [
      {
        id: 'paid',
        mode: 'sales',
        status: 'refunded',
        total: 10000,
        refund: { status: 'success' },
      },
    ],
  })
  page.setData({
    orders: [
      {
        id: 'paid',
        mode: 'sales',
        status: 'paid',
        refund: { status: 'processing', submitting: false },
      },
    ],
  })
  const event = { currentTarget: { dataset: { id: 'paid' } } }
  const first = page.queryRefund(event),
    second = page.queryRefund(event)
  assert.equal(calls, 1)
  finish()
  await Promise.all([first, second])
  assert.equal(page.data.orders[0].statusText, '已退款')
  assert.equal(page.data.orders[0].refundStatusText, '退款成功')
  assert.equal(page.data.acting, false)
})

test('Given 退款提交结果未知 When 错误后刷新 Then 显示服务端处理锁并解除页面忙状态', async () => {
  let modal,
    reads = 0
  const page = load('manage', {
    processRefund: async () => {
      throw new Error('退款结果尚未确认')
    },
    login: async () => ({ role: 'admin' }),
    list: async () => [],
    consignments: async () => [],
    orders: async () => {
      reads++
      return [
        {
          id: 'paid',
          mode: 'sales',
          status: 'paid',
          refund: { status: 'processing', submitting: true },
        },
      ]
    },
  })
  page.setData({
    authorized: true,
    refundOrders: [
      { id: 'paid', total: 10000, refund: { status: 'requested' } },
    ],
  })
  global.wx.showModal = (options) => {
    modal = options
  }
  page.processRefund({ currentTarget: { dataset: { id: 'paid' } } })
  await modal.success({ confirm: true })
  assert.equal(reads, 1)
  assert.equal(page.data.refundOrders[0].refund.submitting, true)
  assert.equal(page.data.refundBusy, false)
})

test('Given 退款提交异常且状态刷新失败 When 返回管理页 Then 隐藏旧操作并允许重新读取', async () => {
  let modal
  const page = load('manage', {
    processRefund: async () => {
      throw new Error('提交结果未知')
    },
    login: async () => ({ role: 'admin' }),
    orders: async () => {
      throw new Error('状态读取失败')
    },
  })
  page.setData({
    authorized: true,
    refundOrders: [
      { id: 'paid', total: 10000, refund: { status: 'requested' } },
    ],
  })
  global.wx.showModal = (options) => {
    modal = options
  }
  page.processRefund({ currentTarget: { dataset: { id: 'paid' } } })
  await modal.success({ confirm: true })
  assert.equal(page.data.authorized, false)
  assert.equal(page.data.error, '状态读取失败')
  assert.equal(page.data.refundBusy, false)
})

test('Given 退款确认弹窗失败 When 同步异常或失败回调 Then 不提交退款并解锁供重试', async () => {
  for (const failure of ['throw', 'callback']) {
    let calls = 0,
      modal
    const messages = []
    const page = load('manage', {
      processRefund: async () => {
        calls++
      },
      login: async () => ({ role: 'admin' }),
      orders: async () => [],
      list: async () => [],
      consignments: async () => [],
    })
    page.setData({
      refundOrders: [
        { id: 'paid', total: 10000, refund: { status: 'requested' } },
      ],
    })
    global.wx.showToast = (options) => messages.push(options.title)
    global.wx.showModal = (options) => {
      if (failure === 'throw') throw new Error('modal unavailable')
      options.fail({ errMsg: 'modal unavailable' })
    }
    const event = { currentTarget: { dataset: { id: 'paid' } } }
    assert.doesNotThrow(() => page.processRefund(event))
    assert.equal(page.data.refundBusy, false)
    assert.equal(calls, 0)
    assert.ok(messages.includes('无法打开退款确认，请重试'))
    global.wx.showModal = (options) => {
      modal = options
    }
    page.processRefund(event)
    await modal.success({ confirm: true })
    assert.equal(calls, 1)
    assert.equal(page.data.refundBusy, false)
  }
})

test('Given 价格排序已启用 When 商品请求失败 Then 显示原始请求错误且结束加载', async () => {
  for (const sortIndex of [1, 2]) {
    const page = load('shop', {
      list: async () => {
        throw new Error('商品读取失败')
      },
    })
    page.setData({ sortIndex })
    await assert.doesNotReject(page.refresh())
    assert.equal(page.data.error, '商品读取失败')
    assert.equal(page.data.loading, false)
  }
})

test('Given 已显示商品 When 重新读取失败再重试 Then 清除旧商品并显示错误，重试恢复', async () => {
  let failed = false
  const product = {
    id: 'bag',
    price: 12345,
    status: 'available',
    image: 'photo',
  }
  const page = load('detail', {
    list: async () => {
      if (failed) throw new Error('商品读取失败')
      return [product]
    },
  })
  await page.onLoad({ id: 'bag' })
  await page.onShow()
  assert.equal(page.data.product.id, 'bag')
  failed = true
  await page.onShow()
  assert.equal(page.data.product, null)
  assert.equal(page.data.error, '商品读取失败')
  assert.equal(page.data.loading, false)
  failed = false
  await page.refresh()
  assert.equal(page.data.error, '')
  assert.equal(page.data.product.id, 'bag')
})

test('Given 商品详情连续刷新 When 旧请求最后失败 Then 保留新商品并忽略旧错误', async () => {
  const pending = []
  const page = load('detail', {
    list: () =>
      new Promise((resolve, reject) => pending.push({ resolve, reject })),
  })
  await page.onLoad({ id: 'bag' })
  const first = page.onShow(),
    second = page.onShow()
  pending[1].resolve([
    { id: 'bag', price: 100, status: 'available', title: '新信息' },
  ])
  await second
  pending[0].reject(new Error('旧请求失败'))
  await first
  assert.equal(page.data.product.title, '新信息')
  assert.equal(page.data.error, '')
  assert.equal(page.data.loading, false)
})

test('Given 详情未就绪或商品不可购买 When 点击购买 Then 拒绝跳转，仅在售商品允许', async () => {
  let calls = 0
  const page = load('detail', {})
  await page.onLoad({ id: 'bag' })
  global.wx.navigateTo = () => {
    calls++
  }
  page.buy()
  for (const state of [
    { product: { status: 'available' }, loading: true, error: '' },
    { product: { status: 'available' }, loading: false, error: '读取失败' },
    { product: { status: 'reserved' }, loading: false, error: '' },
  ]) {
    page.setData(state)
    page.buy()
  }
  assert.equal(calls, 0)
  page.setData({ product: { status: 'available' }, loading: false, error: '' })
  page.buy()
  assert.equal(calls, 1)
})

test('Given 结算商品读取失败 When 重试 Then 显示错误并恢复商品，未就绪时不下单', async () => {
  let failed = true,
    writes = 0
  const page = load('checkout', {
    list: async () => {
      if (failed) throw new Error('商品读取失败')
      return [{ id: 'bag', price: 10000, status: 'available' }]
    },
    placeOrder: async () => {
      writes++
    },
  })
  await page.onLoad({ id: 'bag' })
  await page.submit()
  assert.equal(writes, 0)
  assert.equal(page.data.error, '商品读取失败')
  assert.equal(page.data.loading, false)
  failed = false
  await page.refresh()
  assert.equal(page.data.product.id, 'bag')
  assert.equal(page.data.error, '')
  page.setData({ product: { status: 'reserved' } })
  await page.submit()
  assert.equal(writes, 0)
})

test('Given 结算商品在售 When 连续提交销售订单 Then 只下单一次并按返回订单模式提示', async () => {
  let release,
    calls = 0
  const messages = []
  const page = load('checkout', {
    list: async () => [{ id: 'bag', price: 10000, status: 'available' }],
    placeOrder: async () => {
      calls++
      await new Promise((resolve) => {
        release = resolve
      })
      return { mode: 'sales' }
    },
  })
  global.wx.showToast = (options) => messages.push(options.title)
  global.wx.switchTab = () => {}
  await page.onLoad({ id: 'bag' })
  const first = page.submit(),
    second = page.submit()
  assert.equal(calls, 1)
  release()
  await Promise.all([first, second])
  assert.ok(messages.includes('订单已创建，请查看付款状态'))
  assert.equal(page.data.submitting, false)
})

test('Given 旧订单已显示 When 刷新失败 Then 清除旧操作、显示错误并阻止付款', async () => {
  let writes = 0
  const page = load('orders', {
    orders: async () => {
      throw new Error('订单读取失败')
    },
    prepayOrder: async () => {
      writes++
      return {}
    },
  })
  page.setData({
    orders: [{ id: 'old', mode: 'sales', status: 'pending' }],
    hasSales: true,
  })
  await page.refresh()
  assert.deepEqual(page.data.orders, [])
  assert.equal(page.data.loading, false)
  assert.equal(page.data.error, '订单读取失败')
  await page.pay({ currentTarget: { dataset: { id: 'old' } } })
  assert.equal(writes, 0)
})

test('Given 两次订单读取 When 新请求成功后旧请求失败 Then 保留新订单且不显示旧错误', async () => {
  const pending = []
  const page = load('orders', {
    orders: () =>
      new Promise((resolve, reject) => pending.push({ resolve, reject })),
  })
  const first = page.refresh(),
    second = page.refresh()
  pending[1].resolve([
    { id: 'new', mode: 'sales', status: 'paid', total: 10000 },
  ])
  await second
  pending[0].reject(new Error('旧请求错误'))
  await first
  assert.equal(page.data.orders[0].id, 'new')
  assert.equal(page.data.error, '')
  assert.equal(page.data.loading, false)
})

test('Given 已发起支付的取消确认 When 弹窗期间刷新订单列表 Then 仍先关单而不直接取消', async () => {
  let modal,
    closed = 0,
    cancelled = 0
  const page = load('orders', {
    orders: async () => [],
    closePayment: async () => {
      closed++
    },
    cancelOrder: async () => {
      cancelled++
    },
  })
  page.setData({
    orders: [
      {
        id: 'paid-session',
        mode: 'sales',
        status: 'pending',
        paymentInitiated: true,
      },
    ],
  })
  global.wx.showModal = (options) => {
    modal = options
  }
  page.cancel({ currentTarget: { dataset: { id: 'paid-session' } } })
  await page.refresh()
  await modal.success({ confirm: true })
  assert.equal(closed, 1)
  assert.equal(cancelled, 0)
  assert.equal(page.data.acting, false)
})

test('Given 寄卖列表读取失败 When 已有旧申请 Then 清除旧结果且提供错误状态', async () => {
  const page = load('sell', {
    consignments: async () => {
      throw new Error('申请读取失败')
    },
  })
  page.setData({ applications: [{ id: 'old' }] })
  await page.onShow()
  assert.deepEqual(page.data.applications, [])
  assert.equal(page.data.error, '申请读取失败')
  assert.equal(page.data.loading, false)
  assert.equal(page.data.localDemo, false)
})

test('Given 寄卖列表连续刷新 When 旧请求最后失败 Then 保留新评估结果', async () => {
  const pending = []
  const page = load('sell', {
    consignments: () =>
      new Promise((resolve, reject) => pending.push({ resolve, reject })),
  })
  const first = page.refresh(),
    second = page.refresh()
  pending[1].resolve([{ id: 'new', status: 'accepted' }])
  await second
  pending[0].reject(new Error('旧请求失败'))
  await first
  assert.equal(page.data.applications[0].statusText, '建议寄卖')
  assert.equal(page.data.error, '')
  assert.equal(page.data.loading, false)
})

test('Given 联机寄卖提交中 When 编辑输入 Then 保留提交内容并只提示申请已提交', async () => {
  let release
  const messages = []
  const page = load('sell', {
    consignments: async () => [],
    submitConsignment: () =>
      new Promise((resolve) => {
        release = resolve
      }),
  })
  global.wx.showToast = (options) => messages.push(options.title)
  await page.onShow()
  page.setData({
    brand: '原品牌',
    title: '包',
    condition: '轻微使用',
    phone: '13800138000',
  })
  const submission = page.submit()
  page.input({
    currentTarget: { dataset: { field: 'brand' } },
    detail: { value: '后来输入' },
  })
  assert.equal(page.data.brand, '原品牌')
  release()
  await submission
  assert.ok(messages.includes('申请已提交，等待商家评估'))
  assert.equal(page.data.submitting, false)
})

test('Given 本机或联机商品 When 浏览商城与详情 Then 提示对应场景且联机不宣称支付成功', async () => {
  for (const mode of ['local', 'server']) {
    const store = {
      list: async () => [
        { id: 'bag', price: 10000, status: 'available', image: 'photo' },
      ],
    }
    const shop = load('shop', store)
    global.getApp = () => ({ store, mode })
    await shop.onShow()
    const detail = load('detail', store)
    global.getApp = () => ({ store, mode })
    await detail.onLoad({ id: 'bag' })
    await detail.onShow()
    if (mode === 'local') {
      assert.match(shop.data.noticeText, /演示商城.*插图非实物/)
      assert.match(detail.data.noticeText, /演示商品/)
      assert.equal(detail.data.purchaseLabel, '提交演示订单')
    } else {
      assert.match(shop.data.noticeText, /核验商品照片/)
      assert.match(detail.data.noticeText, /付款状态/)
      assert.equal(detail.data.purchaseLabel, '前往确认订单')
      assert.ok(!shop.data.noticeText.includes('演示'))
      assert.ok(!detail.data.noticeText.includes('支付成功'))
    }
  }
})

test('Given 管理数据已显示 When 刷新失败 Then 清空管理数据并隐藏管理区', async () => {
  const page = load('manage', {
    login: async () => ({ role: 'admin' }),
    orders: async () => {
      throw new Error('读取失败')
    },
  })
  page.setData({
    authorized: true,
    products: [{ id: 'old' }],
    orders: [{}],
    consignments: [{}],
    refundOrders: [{}],
  })
  await page.refresh()
  assert.equal(page.data.authorized, false)
  for (const key of ['products', 'orders', 'consignments', 'refundOrders'])
    assert.deepEqual(page.data[key], [])
  assert.equal(page.data.loading, false)
})

test('Given 旧管理员验证等待中 When 新验证失去权限且旧验证迟到 Then 不恢复管理区', async () => {
  let finish,
    calls = 0,
    reads = 0
  const page = load('manage', {
    login: () =>
      ++calls === 1
        ? new Promise((resolve) => {
            finish = resolve
          })
        : Promise.resolve({ role: 'customer' }),
    orders: async () => {
      reads++
      return []
    },
    list: async () => [],
    consignments: async () => [],
  })
  const old = page.refresh()
  await page.refresh()
  finish({ role: 'admin' })
  await old
  assert.equal(page.data.authorized, false)
  assert.equal(page.data.error, '需要管理员权限')
  assert.equal(reads, 0)
})

test('Given 两次管理刷新 When 旧数据最后返回 Then 保留最新数据', async () => {
  const pending = []
  const page = load('manage', {
    login: async () => ({ role: 'admin' }),
    orders: () => new Promise((resolve) => pending.push(resolve)),
    list: async () => [],
    consignments: async () => [],
  })
  const old = page.refresh()
  await Promise.resolve()
  const current = page.refresh()
  await Promise.resolve()
  pending[1]([{ id: 'new', status: 'pending' }])
  await current
  pending[0]([{ id: 'old', status: 'pending' }])
  await old
  assert.equal(page.data.orders[0].id, 'new')
  assert.equal(page.data.loading, false)
})

test('Given 订单确认弹窗同步失败 When 取消或收货 Then 不写订单且解锁供重试', () => {
  let writes = 0
  const page = load('orders', {
    cancelOrder: async () => {
      writes++
    },
    completeOrder: async () => {
      writes++
    },
  })
  page.setData({ orders: [{ id: 'order', mode: 'sales', status: 'shipped' }] })
  global.wx.showModal = () => {
    throw new Error('弹窗不可用')
  }
  for (const action of ['cancel', 'complete']) {
    assert.doesNotThrow(() =>
      page[action]({ currentTarget: { dataset: { id: 'order' } } })
    )
    assert.equal(page.data.acting, false)
  }
  assert.equal(writes, 0)
})

test('Given 发货确认弹窗同步异常 When 管理员重试 Then 无订单写入且能够重新打开确认', () => {
  let writes = 0,
    opened = 0
  const page = load('manage', {
    shipOrder: async () => {
      writes++
    },
  })
  page.setData({ orders: [{ id: 'paid', mode: 'sales', status: 'paid' }] })
  const event = { currentTarget: { dataset: { id: 'paid' } } }
  global.wx.showModal = () => {
    throw new Error('弹窗不可用')
  }
  assert.doesNotThrow(() => page.ship(event))
  assert.equal(page.data.shipping, false)
  assert.equal(writes, 0)
  global.wx.showModal = (options) => {
    opened++
    options.fail({ errMsg: 'showModal:fail' })
  }
  page.ship(event)
  assert.equal(opened, 1)
  assert.equal(page.data.shipping, false)
  assert.equal(writes, 0)
})

test('Given 本机与联机管理页 When 刷新 Then 管理提示和评估文案符合当前模式', async () => {
  const store = {
    login: async () => ({ role: 'admin' }),
    orders: async () => [],
    list: async () => [],
    consignments: async () => [],
  }
  for (const mode of ['local', 'server']) {
    const page = load('manage', store)
    global.getApp = () => ({ store, mode })
    await page.onShow()
    assert.equal(page.data.localDemo, mode === 'local')
    if (mode === 'local') assert.match(page.data.noticeText, /演示/)
    else {
      assert.doesNotMatch(page.data.noticeText, /演示/)
      assert.match(page.data.noticeText, /新商品默认下架/)
    }
  }
})

test('Given 已填写物流单号 When 确认期间表单变化 Then 提交弹窗显示的原单号', async () => {
  let modal, submitted
  const page = load('manage', {
    shipOrder: async (id, tracking) => {
      submitted = { id, tracking }
    },
  })
  page.refresh = async () => {}
  page.setData({
    orders: [{ id: 'paid', mode: 'sales', status: 'paid' }],
    tracking: { paid: 'SF123456' },
  })
  global.wx.showModal = (options) => {
    modal = options
  }
  page.ship({ currentTarget: { dataset: { id: 'paid' } } })
  assert.match(modal.content, /SF123456/)
  page.setData({ tracking: { paid: 'SF999999' } })
  await modal.success({ confirm: true })
  assert.deepEqual(submitted, { id: 'paid', tracking: 'SF123456' })
  assert.equal(page.data.shipping, false)
})

test('Given 已发货销售订单 When 复制物流单号 Then 只复制当前订单的单号', () => {
  const page = load('orders', {})
  page.setData({
    orders: [
      { id: 'sale', mode: 'sales', status: 'shipped', tracking: 'SF123456' },
      { id: 'demo', tracking: 'demo-code' },
    ],
  })
  const copied = []
  global.wx.setClipboardData = (options) => {
    copied.push(options.data)
  }
  page.copyTracking({ currentTarget: { dataset: { id: 'sale' } } })
  page.copyTracking({ currentTarget: { dataset: { id: 'missing' } } })
  page.copyTracking({ currentTarget: { dataset: { id: 'demo' } } })
  assert.deepEqual(copied, ['SF123456'])
})

test('Given 物流复制失败 When 平台抛异常或返回失败 Then 提示重试且不产生未处理异常', () => {
  const page = load('orders', {})
  page.setData({
    orders: [
      { id: 'sale', mode: 'sales', status: 'shipped', tracking: 'SF123456' },
    ],
  })
  const notices = []
  global.wx.showToast = (options) => notices.push(options.title)
  for (const fail of [
    (options) => options.fail(),
    () => {
      throw new Error('clipboard unavailable')
    },
  ]) {
    global.wx.setClipboardData = fail
    assert.doesNotThrow(() =>
      page.copyTracking({ currentTarget: { dataset: { id: 'sale' } } })
    )
  }
  assert.deepEqual(notices, ['复制失败，请重试', '复制失败，请重试'])
})

test('Given 管理表单草稿 When 刷新重建列表 Then 保留草稿且输入框绑定同一状态', async () => {
  const page = load('manage', {
    login: async () => ({ role: 'admin' }),
    orders: async () => [{ id: 'paid', mode: 'sales', status: 'paid' }],
    list: async () => [],
    consignments: async () => [{ id: 'sell', status: 'pending' }],
  })
  page.setData = function (values) {
    for (const [key, value] of Object.entries(values)) {
      const parts = key.split('.')
      if (parts.length === 2) this.data[parts[0]][parts[1]] = value
      else this.data[key] = value
    }
  }
  page.trackingInput({
    currentTarget: { dataset: { id: 'paid' } },
    detail: { value: 'SF123456' },
  })
  page.noteInput({
    currentTarget: { dataset: { id: 'sell' } },
    detail: { value: '请补充附件照片' },
  })
  await page.refresh()
  assert.equal(page.data.tracking.paid, 'SF123456')
  assert.equal(page.data.notes.sell, '请补充附件照片')
  const template = require('node:fs').readFileSync(
    require('node:path').join(
      __dirname,
      '../../resale/pages/manage/manage.wxml'
    ),
    'utf8'
  )
  for (const [handler, binding] of [
    ['trackingInput', 'tracking[item.id]'],
    ['noteInput', 'notes[item.id]'],
  ]) {
    const input = template.match(
      new RegExp('<input[^>]*bindinput="' + handler + '"[^>]*/>')
    )[0]
    assert.ok(
      input.includes('value="{{' + binding + '}}"'),
      handler + ' must display its draft'
    )
  }
})

test('Given 商品多张照片 When 点击细节图 Then 从所选照片打开完整图集', () => {
  const page = load('detail', {})
  const images = [
    'https://example.test/front.jpg',
    'https://example.test/defect.jpg',
  ]
  page.setData({ product: { images } })
  let preview
  global.wx.previewImage = (options) => {
    preview = options
  }
  page.preview({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(preview.current, images[1])
  assert.deepEqual(preview.urls, images)
  preview = null
  page.preview({ currentTarget: { dataset: { index: 9 } } })
  assert.equal(preview, null)
})

test('Given 商品照片预览失败 When 平台失败或商品正在刷新 Then 提示重试且不预览过期图片', () => {
  const page = load('detail', {})
  page.setData({ product: { images: ['https://example.test/front.jpg'] } })
  const notices = []
  global.wx.showToast = (options) => notices.push(options.title)
  global.wx.previewImage = (options) => options.fail()
  const event = { currentTarget: { dataset: { index: 0 } } }
  page.preview(event)
  global.wx.previewImage = () => {
    throw new Error('preview unavailable')
  }
  assert.doesNotThrow(() => page.preview(event))
  assert.deepEqual(notices, ['图片预览失败，请重试', '图片预览失败，请重试'])
  page.setData({ loading: true })
  page.preview(event)
  assert.equal(notices.length, 2)
})

test('Given 连续选择两件库存编辑 When 旧读取迟到 Then 保留最新选择且取消编辑不会被旧读取恢复', async () => {
  const pending = []
  const page = load('manage', {
    list: () => new Promise((resolve) => pending.push(resolve)),
  })
  const products = [
    { id: 'old', price: 100, images: [] },
    { id: 'new', price: 200, images: [] },
  ]
  const first = page.edit({ currentTarget: { dataset: { id: 'old' } } })
  const second = page.edit({ currentTarget: { dataset: { id: 'new' } } })
  pending[1](products)
  await second
  pending[0](products)
  await first
  assert.equal(page.data.form.id, 'new')
  const late = page.edit({ currentTarget: { dataset: { id: 'old' } } })
  page.reset()
  pending[2](products)
  await late
  assert.deepEqual(page.data.form, { category: '包袋' })
})

test('Given 各状态库存 When 管理页刷新或失去权限 Then 汇总准确且无旧统计残留', async () => {
  let role = 'admin'
  const page = load('manage', {
    login: async () => ({ role }),
    orders: async () => [],
    consignments: async () => [],
    list: async () =>
      ['available', 'available', 'offline', 'reserved', 'sold'].map(
        (status, id) => ({ id: String(id), status, price: 100 })
      ),
  })
  await page.refresh()
  assert.deepEqual(page.data.inventoryCounts, {
    available: 2,
    offline: 1,
    reserved: 1,
    sold: 1,
  })
  role = 'customer'
  await page.refresh()
  assert.deepEqual(page.data.inventoryCounts, {
    available: 0,
    offline: 0,
    reserved: 0,
    sold: 0,
  })
  assert.equal(page.data.authorized, false)
})

test('Given 多状态库存 When 选择筛选并刷新 Then 只显示所选状态且保留完整统计', async () => {
  let products = ['available', 'offline', 'reserved', 'sold'].map(
    (status, id) => ({ id: String(id), status, price: 100 })
  )
  const page = load('manage', {
    login: async () => ({ role: 'admin' }),
    list: async () => products,
    orders: async () => [],
    consignments: async () => [],
  })
  await page.refresh()
  page.filterInventory({ currentTarget: { dataset: { status: 'offline' } } })
  assert.deepEqual(
    page.data.visibleProducts.map((p) => p.id),
    ['1']
  )
  assert.equal(page.data.inventoryCounts.available, 1)
  products = products.concat({ id: 'added', status: 'offline', price: 200 })
  await page.refresh()
  assert.deepEqual(
    page.data.visibleProducts.map((p) => p.id),
    ['1', 'added']
  )
  page.filterInventory({ currentTarget: { dataset: { status: 'all' } } })
  assert.equal(page.data.visibleProducts.length, 5)
  page.filterInventory({ currentTarget: { dataset: { status: 'invalid' } } })
  assert.equal(page.data.inventoryStatus, 'all')
})

test('Given 待付款订单 When 主动查单且重复点击 Then 只查一次并刷新服务端状态', async () => {
  let release,
    calls = 0,
    refreshes = 0
  const page = load('orders', {
    queryPayment: async (id) => {
      calls++
      assert.equal(id, 'sale')
      await new Promise((resolve) => {
        release = resolve
      })
    },
  })
  page.refresh = async () => {
    refreshes++
  }
  page.setData({
    orders: [
      { id: 'sale', mode: 'sales', status: 'pending', paymentInitiated: true },
    ],
  })
  const event = { currentTarget: { dataset: { id: 'sale' } } }
  const first = page.queryPayment(event),
    second = page.queryPayment(event)
  assert.equal(calls, 1)
  release()
  await Promise.all([first, second])
  assert.equal(refreshes, 1)
  assert.equal(page.data.acting, false)
})

test('Given 支付窗口成功但查单网络失败 When 返回订单 Then 仍刷新并解除付款锁', async () => {
  let refreshed = 0
  const page = load('orders', {
    prepayOrder: async () => ({}),
    queryPayment: async () => {
      throw new Error('付款结果尚未确认')
    },
  })
  page.refresh = async () => {
    refreshed++
  }
  global.wx.requestPayment = (options) => options.success({})
  await page.pay({ currentTarget: { dataset: { id: 'sale' } } })
  assert.equal(refreshed, 1)
  assert.equal(page.data.paying, false)
})

test('Given 收藏存储失败 When 读取损坏记录或写入失败 Then 提示错误且不显示未保存收藏', () => {
  const page = load('detail', {})
  page.id = 'bag'
  const notices = []
  global.wx.showToast = (options) => notices.push(options.title)
  global.wx.getStorageSync = () => ({ damaged: true })
  global.wx.setStorageSync = () => {
    throw new Error('write unavailable')
  }
  assert.doesNotThrow(() => page.favorite())
  assert.equal(page.data.favorite, false)
  global.wx.getStorageSync = () => []
  assert.doesNotThrow(() => page.favorite())
  assert.equal(page.data.favorite, false)
  assert.deepEqual(notices, [
    '收藏记录无效，请先核对本机数据',
    '收藏未能保存，请重试',
  ])
})

test('Given 收藏存储不可读 When 浏览商城和详情 Then 商品仍显示且详情收藏状态提示未确认', async () => {
  const store = {
    list: async () => [
      { id: 'bag', status: 'available', price: 100, images: [] },
    ],
  }
  const shop = load('shop', store)
  global.wx.getStorageSync = () => {
    throw new Error('storage unavailable')
  }
  await shop.refresh()
  assert.equal(shop.data.products[0].id, 'bag')
  assert.equal(shop.data.error, '')
  const detail = load('detail', store)
  detail.id = 'bag'
  global.wx.getStorageSync = () => ({ damaged: true })
  await detail.refresh()
  assert.equal(detail.data.product.id, 'bag')
  assert.equal(detail.data.error, '')
  assert.match(detail.data.favoriteError, /收藏/)
})

test('Given 库存管理页 When 新增、取消或编辑商品 Then 按需展开表单且不残留新增草稿', async () => {
  const page = load('manage', {
    list: async () => [
      { id: 'bag', price: 10000, category: '包袋', images: [] },
    ],
  })
  assert.equal(page.data.editorOpen, false)
  page.newProduct()
  assert.equal(page.data.editorOpen, true)
  assert.deepEqual(page.data.form, { category: '包袋' })
  page.reset()
  assert.equal(page.data.editorOpen, false)
  await page.edit({ currentTarget: { dataset: { id: 'bag' } } })
  assert.equal(page.data.editorOpen, true)
  assert.equal(page.data.form.id, 'bag')
})

test('Given 管理库存照片 When 点击缩略图 Then 使用所选商品图集且未知商品不打开', () => {
  const page = load('manage', {})
  page.setData({
    products: [
      {
        id: 'bag',
        images: [
          'https://example.test/front.jpg',
          'https://example.test/back.jpg',
        ],
      },
      { id: 'legacy', image: '/assets/products/bag.png' },
    ],
  })
  const opened = []
  global.wx.previewImage = (options) => opened.push(options)
  const click = (id) =>
    page.previewProduct({ currentTarget: { dataset: { id } } })
  click('bag')
  click('legacy')
  click('missing')
  assert.equal(opened.length, 2)
  assert.deepEqual(opened[0].urls, page.data.products[0].images)
  assert.equal(opened[0].current, page.data.products[0].images[0])
  assert.deepEqual(opened[1].urls, ['/assets/products/bag.png'])
})
