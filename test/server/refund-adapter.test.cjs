const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createRefund } = require('../../server/refund.cjs')
const { createQueryRefund } = require('../../server/query-refund.cjs')
test('Given 可信退款申请 When 提交 Then 金额来自订单且只接受匹配的已签名响应', async () => {
  const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  let wrong = false,
    captured
  const config = {
    mchid: 'merchant',
    serial: 'cert',
    privateKey: keys.privateKey,
    publicKeys: new Map([['platform', keys.publicKey]]),
    request: async (url, options) => {
      assert.equal(
        url,
        'https://api.mch.weixin.qq.com/v3/refund/domestic/refunds' +
          (options.method === 'GET' ? '/REFUND-1' : '')
      )
      if (options.method === 'POST') captured = JSON.parse(options.body)
      else assert.equal(options.body, undefined)
      const body = JSON.stringify({
        refund_id: 'platform-refund',
        out_refund_no: 'REFUND-1',
        transaction_id: wrong ? 'other' : 'receipt',
        out_trade_no: 'ORDER-1',
        status: 'PROCESSING',
        amount: { total: 10000, refund: 10000, currency: 'CNY' },
      })
      const timestamp = String(Math.floor(Date.now() / 1000)),
        nonce = 'nonce'
      const signature = crypto
        .sign(
          'RSA-SHA256',
          Buffer.from(`${timestamp}\n${nonce}\n${body}\n`),
          keys.privateKey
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
  }
  const refund = createRefund(config)
  const order = {
    id: 'ORDER-1',
    mode: 'sales',
    status: 'paid',
    transactionId: 'receipt',
    total: 10000,
    refund: {
      id: 'REFUND-1',
      status: 'requested',
      reason: '不再需要'.repeat(50),
    },
  }
  assert.equal((await refund(order)).status, 'PROCESSING')
  assert.deepEqual(captured.amount, {
    total: 10000,
    refund: 10000,
    currency: 'CNY',
  })
  assert.ok(Buffer.byteLength(captured.reason) <= 80)
  const query = createQueryRefund(config)
  assert.equal((await query(order)).status, 'PROCESSING')
  wrong = true
  await assert.rejects(refund(order), /不匹配/)
  await assert.rejects(query(order), /不匹配/)
})

test('Given 已验签退款查询错误 When 仅404且RESOURCE_NOT_EXISTS Then 返回明确未找到，其他错误不可代替', async () => {
  const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  let status = 404,
    code = 'RESOURCE_NOT_EXISTS',
    signed = true
  const query = createQueryRefund({
    mchid: 'merchant',
    serial: 'cert',
    privateKey: keys.privateKey,
    publicKeys: new Map([['platform', keys.publicKey]]),
    request: async () => {
      const body = JSON.stringify({ code })
      const timestamp = String(Math.floor(Date.now() / 1000)),
        nonce = 'nonce'
      const headers = signed
        ? {
            'wechatpay-timestamp': timestamp,
            'wechatpay-nonce': nonce,
            'wechatpay-serial': 'platform',
            'wechatpay-signature': crypto
              .sign(
                'RSA-SHA256',
                Buffer.from(`${timestamp}\n${nonce}\n${body}\n`),
                keys.privateKey
              )
              .toString('base64'),
          }
        : {}
      return new Response(body, { status, headers })
    },
  })
  const order = { mode: 'sales', refund: { id: 'REFUND-1' } }
  assert.deepEqual(await query(order), { status: 'NOT_FOUND' })
  status = 500
  await assert.rejects(query(order), /未确认/)
  status = 404
  code = 'MCH_NOT_EXISTS'
  await assert.rejects(query(order), /未确认/)
  code = 'RESOURCE_NOT_EXISTS'
  signed = false
  await assert.rejects(query(order))
})
