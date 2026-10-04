const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createPrepay } = require('../../server/prepay.cjs')
test('Given 待付款订单 When 预下单 Then 金额用户取订单且请求和客户端参数签名有效', async () => {
  const merchant = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const platform = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  let captured
  let prepayId = 'prepay-test'
  let nullResponse = false
  const prepay = createPrepay({
    appid: 'app',
    mchid: 'merchant',
    serial: 'merchant-cert',
    privateKey: merchant.privateKey,
    publicKeys: new Map([['platform', platform.publicKey]]),
    notifyUrl: 'https://example.test/payment/notify',
    request: async (url, options) => {
      captured = JSON.parse(options.body)
      const auth = options.headers.Authorization
      const fields = Object.fromEntries(
        [...auth.matchAll(/(\w+)="([^"]+)"/g)].map(m => [m[1], m[2]])
      )
      assert.ok(
        crypto.verify(
          'RSA-SHA256',
          Buffer.from(
            `POST\n/v3/pay/transactions/jsapi\n${fields.timestamp}\n${fields.nonce_str}\n${options.body}\n`
          ),
          merchant.publicKey,
          Buffer.from(fields.signature, 'base64')
        )
      )
      const body = JSON.stringify(
          nullResponse ? null : { prepay_id: prepayId }
        ),
        timestamp = String(Math.floor(Date.now() / 1000)),
        nonce = 'nonce'
      const signature = crypto
        .sign(
          'RSA-SHA256',
          Buffer.from(`${timestamp}\n${nonce}\n${body}\n`),
          platform.privateKey
        )
        .toString('base64')
      return new Response(body, {
        status: 200,
        headers: {
          'wechatpay-timestamp': timestamp,
          'wechatpay-nonce': nonce,
          'wechatpay-signature': signature,
          'wechatpay-serial': 'platform',
        },
      })
    },
  })
  const result = await prepay({
    id: 'ORDER-1',
    mode: 'sales',
    status: 'pending',
    title: '手袋',
    total: 10000,
    ownerId: 'buyer',
  })
  assert.equal(captured.amount.total, 10000)
  assert.equal(captured.payer.openid, 'buyer')
  assert.ok(
    crypto.verify(
      'RSA-SHA256',
      Buffer.from(
        `app\n${result.timeStamp}\n${result.nonceStr}\n${result.package}\n`
      ),
      merchant.publicKey,
      Buffer.from(result.paySign, 'base64')
    )
  )
  await prepay({
    id: 'ORDER-1',
    mode: 'sales',
    status: 'pending',
    title: '古董手袋'.repeat(40),
    total: 10000,
    ownerId: 'buyer',
  })
  assert.equal([...captured.description].length, 127)
  await assert.rejects(
    () =>
      prepay({
        id: 'x',
        mode: 'sales',
        status: 'pending',
        title: '手袋',
        total: 10000,
        ownerId: 'buyer',
      }),
    /不可支付/
  )
  prepayId = 'x'.repeat(65)
  await assert.rejects(
    () =>
      prepay({
        id: 'ORDER-1',
        mode: 'sales',
        status: 'pending',
        title: '手袋',
        total: 10000,
        ownerId: 'buyer',
      }),
    /支付响应无效/
  )
  nullResponse = true
  await assert.rejects(
    () =>
      prepay({
        id: 'ORDER-1',
        mode: 'sales',
        status: 'pending',
        title: '手袋',
        total: 10000,
        ownerId: 'buyer',
      }),
    error =>
      error instanceof require('../../resale/services/errors').BusinessError
  )
})
