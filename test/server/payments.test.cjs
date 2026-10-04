const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createPayments } = require('../../server/payments.cjs')
test('Given 完整商户配置 When 装配支付 Then 提供全部可信适配器且缺少通知密钥时拒绝', () => {
  const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const config = {
    appid: 'app',
    mchid: 'merchant',
    serial: 'cert',
    privateKey: keys.privateKey,
    publicKeys: new Map([['platform', keys.publicKey]]),
    apiKey: crypto.randomBytes(32),
    notifyUrl: 'https://example.test/payment/notify',
    request: async () => {
      throw new Error('Unexpected network call')
    },
  }
  const payments = createPayments(config)
  for (const name of [
    'query',
    'prepay',
    'closePayment',
    'verifyPayment',
    'refund',
    'queryRefund',
  ])
    assert.equal(typeof payments[name], 'function')
  assert.throws(() => createPayments({ ...config, apiKey: undefined }), /配置/)
})
