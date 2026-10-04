const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const { createService } = require('../../server/service.cjs')
const { start } = require('../../server/start.cjs')
const { acquireRuntimeLock } = require('../../server/runtime-lock.cjs')
function setup(t, { paid = false, refund = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-payment-start-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const filename = path.join(dir, 'resale.db')
  const service = createService(
    filename,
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
  const order = service.execute(
    { id: 'buyer', role: 'customer' },
    'placeOrder',
    {
      productId: 'bag',
      receiver: { name: '测试', phone: '13800138000', address: '测试地址' },
    }
  )
  service.preparePayment({ id: 'buyer' }, order.id)
  if (paid)
    service.recordPayment({
      orderId: order.id,
      total: 10000,
      payerId: 'buyer',
      transactionId: 'receipt',
    })
  if (refund) {
    service.execute({ id: 'buyer' }, 'requestRefund', {
      id: order.id,
      reason: '不再需要',
    })
    service.beginRefund({ id: 'admin', role: 'admin' }, order.id)
  }
  service.close()
  return {
    filename,
    orderId: order.id,
    env: {
      WECHAT_APPID: 'local-test-app',
      WECHAT_APP_SECRET: require('node:crypto').randomBytes(32).toString('hex'),
      SCP_DATABASE: filename,
      PORT: '0',
    },
  }
}
function adapters(query) {
  return {
    query,
    prepay: async () => ({}),
    closePayment: async () => {},
    verifyPayment: () => ({}),
    refund: async () => ({}),
    queryRefund: async () => ({}),
  }
}
test('Given 遗留支付锁 When 启动可信支付服务 Then 先恢复再监听且等待期间拒绝第二实例', async (t) => {
  const { env } = setup(t)
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const server = start(env, {
    payments: adapters(async () => {
      await gate
      return { state: 'NOTPAY' }
    }),
  })
  t.after(async () => {
    release()
    await new Promise((resolve) => server.close(resolve))
  })
  assert.equal(server.listening, false)
  assert.throws(() => start(env), /实例/)
  release()
  assert.equal(await server.ready, true)
  assert.equal(server.listening, true)
})
test('Given 未能恢复的支付状态 When 启动 Then 不监听并释放运行锁', async (t) => {
  const { env, filename } = setup(t)
  const server = start(env, {
    payments: adapters(async () => {
      throw new Error('offline')
    }),
  })
  assert.equal(await server.ready, false)
  assert.equal(server.listening, false)
  acquireRuntimeLock(filename)()
})
test('Given 本地已付款但平台已关闭 When 启动恢复 Then 拒绝监听并保留订单待核对', async (t) => {
  const { env, filename } = setup(t, { paid: true })
  const server = start(env, {
    payments: adapters(async () => ({ state: 'CLOSED' })),
  })
  assert.equal(await server.ready, false)
  assert.equal(server.listening, false)
  acquireRuntimeLock(filename)()
  const service = createService(filename, [], { salesMode: true })
  try {
    const order = service.execute({ id: 'buyer' }, 'orders')[0]
    assert.equal(order.status, 'paid')
    assert.equal(order.paymentPreparing, true)
    assert.equal(service.execute(null, 'list').length, 0)
  } finally {
    service.close()
  }
})
test('Given 启动恢复正在等待 When 关闭服务后收到迟到付款结果 Then 不记账不监听不再发出启动错误', async (t) => {
  const { env, filename } = setup(t)
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let errors = 0
  const server = start(env, {
    payments: adapters(async (order) => {
      await gate
      return {
        state: 'SUCCESS',
        receipt: {
          orderId: order.id,
          total: 10000,
          payerId: 'buyer',
          transactionId: 'late-receipt',
        },
      }
    }),
  })
  server.on('error', () => {
    errors++
  })
  await new Promise((resolve) => server.close(resolve))
  assert.equal(await server.ready, false)
  release()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(server.listening, false)
  assert.equal(errors, 0)
  const service = createService(filename, [], { salesMode: true })
  try {
    assert.equal(
      service.execute({ id: 'buyer' }, 'orders')[0].status,
      'pending'
    )
  } finally {
    service.close()
  }
  acquireRuntimeLock(filename)()
})
test('Given 遗留退款提交 When 启动 Then 等待退款查询完成才监听', async (t) => {
  const { env, orderId } = setup(t, { paid: true, refund: true })
  let release, entered
  const gate = new Promise((resolve) => {
      release = resolve
    }),
    querying = new Promise((resolve) => {
      entered = resolve
    })
  const payments = adapters(async () => ({
    state: 'SUCCESS',
    receipt: {
      orderId,
      total: 10000,
      payerId: 'buyer',
      transactionId: 'receipt',
    },
  }))
  payments.queryRefund = async () => {
    entered()
    await gate
    return { status: 'SUCCESS', platformRefundId: 'platform' }
  }
  const server = start(env, { payments })
  t.after(async () => {
    release()
    await new Promise((resolve) => server.close(resolve))
  })
  await querying
  assert.equal(server.listening, false)
  release()
  assert.equal(await server.ready, true)
})

test('Given 销售适配器缺少任一退款能力 When 启动 Then 在创建数据库和监听前拒绝', (t) => {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'scp-incomplete-adapters-')
  )
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const filename = path.join(directory, 'not-created', 'resale.db')
  for (const key of [
    'query',
    'prepay',
    'closePayment',
    'verifyPayment',
    'refund',
    'queryRefund',
  ]) {
    for (const value of [undefined, null, {}]) {
      const payments = adapters(async () => ({ state: 'NOTPAY' }))
      payments[key] = value
      assert.throws(
        () => start({ SCP_DATABASE: filename }, { payments }),
        /可信支付适配器不完整/
      )
      assert.equal(fs.existsSync(path.dirname(filename)), false)
    }
  }
})

test('Given 未创建的遗留退款 When 启动查询明确未找到 Then 保留库存与编号并恢复为待管理员处理', async (t) => {
  const { env, filename, orderId } = setup(t, { paid: true, refund: true })
  const before = createService(filename, [], { salesMode: true })
  const refundId = before.execute({ id: 'buyer' }, 'orders')[0].refund.id
  before.close()
  const payments = adapters(async () => ({
    state: 'SUCCESS',
    receipt: {
      orderId,
      total: 10000,
      payerId: 'buyer',
      transactionId: 'receipt',
    },
  }))
  payments.queryRefund = async () => ({ status: 'NOT_FOUND' })
  const server = start(env, { payments })
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
  })
  assert.equal(await server.ready, true)
  const service = createService(filename, [], { salesMode: true })
  try {
    const order = service.execute({ id: 'buyer' }, 'orders')[0]
    assert.equal(order.status, 'paid')
    assert.equal(order.refund.id, refundId)
    assert.equal(order.refund.status, 'requested')
    assert.equal(order.refund.submitting, false)
    assert.equal(
      service.execute({ id: 'admin', role: 'admin' }, 'list')[0].status,
      'reserved'
    )
  } finally {
    service.close()
  }
})

test('Given 遗留关单且平台未付款 When 启动 Then 等关单确认后才监听并持久取消', async (t) => {
  const { env, filename, orderId } = setup(t)
  const service = createService(filename, [], { salesMode: true })
  service.finishPaymentPreparation(orderId)
  service.beginPaymentClose({ id: 'buyer' }, orderId)
  service.close()
  let release,
    calls = 0
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const payments = adapters(async () => ({ state: 'NOTPAY' }))
  payments.closePayment = async (order) => {
    calls++
    assert.equal(order.id, orderId)
    await gate
  }
  const server = start(env, { payments })
  t.after(async () => {
    release()
    await new Promise((resolve) => server.close(resolve))
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls, 1)
  assert.equal(server.listening, false)
  release()
  assert.equal(await server.ready, true)
  const state = createService(filename, [], { salesMode: true })
  try {
    assert.equal(
      state.execute({ id: 'buyer' }, 'orders')[0].status,
      'cancelled'
    )
    assert.equal(state.execute(null, 'list').length, 1)
  } finally {
    state.close()
  }
})
