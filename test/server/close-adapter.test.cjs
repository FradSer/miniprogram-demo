const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createClosePayment } = require('../../server/close-payment.cjs')
test('Given 微信关单成功响应 When 验证签名 Then 才确认关单并支持无正文204', async () => {
  const merchant = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }),
    platform = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const close = createClosePayment({
    mchid: 'merchant',
    serial: 'merchant-cert',
    privateKey: merchant.privateKey,
    publicKeys: new Map([['platform', platform.publicKey]]),
    request: async (url, options) => {
      assert.ok(url.endsWith('/ORDER-1/close'))
      assert.equal(JSON.parse(options.body).mchid, 'merchant')
      const timestamp = String(Math.floor(Date.now() / 1000)),
        nonce = 'nonce'
      const signature = crypto
        .sign(
          'RSA-SHA256',
          Buffer.from(`${timestamp}\n${nonce}\n\n`),
          platform.privateKey
        )
        .toString('base64')
      return new Response(null, {
        status: 204,
        headers: {
          'wechatpay-timestamp': timestamp,
          'wechatpay-nonce': nonce,
          'wechatpay-signature': signature,
          'wechatpay-serial': 'platform',
        },
      })
    },
  })
  await close({ id: 'ORDER-1', mode: 'sales', status: 'pending' })
})
test('Given 未签名204响应 When 关闭付款 Then 不能确认成功', async () => {
  const merchant = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const close = createClosePayment({
    mchid: 'merchant',
    serial: 'cert',
    privateKey: merchant.privateKey,
    publicKeys: new Map([['platform', merchant.publicKey]]),
    request: async () => new Response(null, { status: 204 }),
  })
  await assert.rejects(
    close({ id: 'ORDER-1', mode: 'sales', status: 'pending' }),
    /验证/
  )
})
