const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createQueryPayment } = require('../../server/query-payment.cjs')
test('Given 已签名查询响应 When 核对订单 Then 验证GET签名并返回可信支付回执', async () => {
  const merchant = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }),
    platform = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  let responsePatch = {}
  let nullResponse = false
  const query = createQueryPayment({
    appid: 'app',
    mchid: 'merchant',
    serial: 'cert',
    privateKey: merchant.privateKey,
    publicKeys: new Map([['platform', platform.publicKey]]),
    request: async (url, options) => {
      assert.equal(options.method, 'GET')
      assert.equal(options.body, undefined)
      const fields = Object.fromEntries(
        [...options.headers.Authorization.matchAll(/(\w+)="([^"]+)"/g)].map(
          (m) => [m[1], m[2]]
        )
      )
      const parsed = new URL(url)
      assert.ok(
        crypto.verify(
          'RSA-SHA256',
          Buffer.from(
            `GET\n${parsed.pathname + parsed.search}\n${fields.timestamp}\n${fields.nonce_str}\n\n`
          ),
          merchant.publicKey,
          Buffer.from(fields.signature, 'base64')
        )
      )
      const body = JSON.stringify(
        nullResponse
          ? null
          : {
              appid: 'app',
              mchid: 'merchant',
              out_trade_no: 'ORDER-1',
              trade_state: 'SUCCESS',
              transaction_id: 'receipt',
              amount: { total: 10000, currency: 'CNY' },
              payer: { openid: 'buyer' },
              ...responsePatch,
            }
      )
      const timestamp = String(Math.floor(Date.now() / 1000)),
        nonce = 'nonce',
        signature = crypto
          .sign(
            'RSA-SHA256',
            Buffer.from(`${timestamp}\n${nonce}\n${body}\n`),
            platform.privateKey
          )
          .toString('base64')
      return new Response(body, {
        headers: {
          'wechatpay-timestamp': timestamp,
          'wechatpay-nonce': nonce,
          'wechatpay-signature': signature,
          'wechatpay-serial': 'platform',
        },
      })
    },
  })
  const result = await query({
    id: 'ORDER-1',
    mode: 'sales',
    total: 10000,
    ownerId: 'buyer',
  })
  assert.equal(result.state, 'SUCCESS')
  assert.equal(result.receipt.payerId, 'buyer')
  for (const patch of [
    { appid: 'other-app' },
    { mchid: 'other-merchant' },
    { out_trade_no: 'OTHER-ORDER' },
    { amount: { total: 9999, currency: 'CNY' } },
    { payer: { openid: 'other-buyer' } },
    { trade_state: 'CLOSED', amount: { total: 9999, currency: 'CNY' } },
    { trade_state: 'CLOSED', payer: { openid: 'other-buyer' } },
  ]) {
    responsePatch = patch
    await assert.rejects(
      query({ id: 'ORDER-1', mode: 'sales', total: 10000, ownerId: 'buyer' }),
      /响应无效|不匹配/
    )
  }
  responsePatch = { trade_state: 'CLOSED', amount: undefined, payer: undefined }
  assert.deepEqual(
    await query({
      id: 'ORDER-1',
      mode: 'sales',
      total: 10000,
      ownerId: 'buyer',
    }),
    { state: 'CLOSED' }
  )
  nullResponse = true
  await assert.rejects(
    query({ id: 'ORDER-1', mode: 'sales', total: 10000, ownerId: 'buyer' }),
    (error) =>
      error instanceof require('../../resale/services/errors').BusinessError
  )
})
test('Given 待完成查单请求 When 恢复控制器取消 Then 请求收到取消且无付款回执', async () => {
  const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const controller = new AbortController()
  let observedSignal
  const query = createQueryPayment({
    appid: 'app',
    mchid: 'merchant',
    serial: 'cert',
    privateKey: keys.privateKey,
    publicKeys: new Map([['platform', keys.publicKey]]),
    request: async (url, { signal }) => {
      observedSignal = signal
      controller.abort()
      signal.throwIfAborted()
      throw new Error('Cancellation was not forwarded')
    },
  })
  await assert.rejects(
    query(
      { id: 'ORDER-1', mode: 'sales', total: 10000, ownerId: 'buyer' },
      { signal: controller.signal }
    ),
    /暂时不可用/
  )
  assert.equal(observedSignal.aborted, true)
})

test('Given 已验签错误响应 When 仅404订单不存在 Then 返回明确缺失且其他错误拒绝', async () => {
  const merchant = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const platform = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  let status = 404,
    code = 'ORDER_NOT_EXIST',
    signed = true
  const query = createQueryPayment({
    appid: 'app',
    mchid: 'merchant',
    serial: 'cert',
    privateKey: merchant.privateKey,
    publicKeys: new Map([['platform', platform.publicKey]]),
    request: async () => {
      const raw = JSON.stringify({ code }),
        timestamp = String(Math.floor(Date.now() / 1000)),
        nonce = 'nonce'
      const signature = crypto
        .sign(
          'RSA-SHA256',
          Buffer.from(`${timestamp}\n${nonce}\n${raw}\n`),
          platform.privateKey
        )
        .toString('base64')
      return new Response(raw, {
        status,
        headers: signed
          ? {
              'wechatpay-timestamp': timestamp,
              'wechatpay-nonce': nonce,
              'wechatpay-signature': signature,
              'wechatpay-serial': 'platform',
            }
          : {},
      })
    },
  })
  const order = { id: 'ORDER-1', mode: 'sales' }
  assert.deepEqual(await query(order), { state: 'NOT_FOUND' })
  code = 'MCH_NOT_EXISTS'
  await assert.rejects(query(order))
  code = 'ORDER_NOT_EXIST'
  status = 500
  await assert.rejects(query(order))
  status = 404
  signed = false
  await assert.rejects(query(order))
})
