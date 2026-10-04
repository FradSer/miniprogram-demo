const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const {
  createPaymentNotificationVerifier,
} = require('../../server/payment-notification.cjs')
function setup() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  })
  const key = crypto.randomBytes(32)
  const serial = 'test-key-id',
    timestamp = String(Math.floor(Date.now() / 1000)),
    nonce = crypto.randomBytes(12).toString('hex')
  function encode(overrides = {}, omitAAD = false) {
    const data = {
      appid: 'test-app',
      mchid: 'test-merchant',
      out_trade_no: 'ORDER-1',
      trade_state: 'SUCCESS',
      transaction_id: 'test-transaction',
      amount: { total: 10000, currency: 'CNY' },
      payer: { openid: 'buyer' },
      ...overrides,
    }
    const resourceNonce = crypto.randomBytes(12).toString('hex').slice(0, 12),
      aad = omitAAD ? '' : 'transaction'
    const cipher = crypto.createCipheriv('aes-256-gcm', key, resourceNonce)
    cipher.setAAD(Buffer.from(aad))
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(data)),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString('base64')
    const body = JSON.stringify({
      event_type: 'TRANSACTION.SUCCESS',
      resource: {
        algorithm: 'AEAD_AES_256_GCM',
        original_type: 'transaction',
        nonce: resourceNonce,
        ...(omitAAD ? {} : { associated_data: aad }),
        ciphertext,
      },
    })
    const signature = crypto
      .sign(
        'RSA-SHA256',
        Buffer.from(`${timestamp}\n${nonce}\n${body}\n`),
        privateKey
      )
      .toString('base64')
    return {
      body,
      headers: {
        'wechatpay-serial': serial,
        'wechatpay-timestamp': timestamp,
        'wechatpay-nonce': nonce,
        'wechatpay-signature': signature,
      },
    }
  }
  return {
    encode,
    verify: createPaymentNotificationVerifier({
      appid: 'test-app',
      mchid: 'test-merchant',
      apiKey: key,
      publicKeys: new Map([[serial, publicKey]]),
    }),
  }
}
test('Given 已签名加密通知 When 验签解密 Then 提取可信订单金额和付款用户', () => {
  const { encode, verify } = setup()
  const notification = encode()
  assert.deepEqual(verify(notification.headers, notification.body), {
    orderId: 'ORDER-1',
    total: 10000,
    payerId: 'buyer',
    transactionId: 'test-transaction',
  })
})
test('Given 篡改或错误商户通知 When 验证 Then 拒绝记账', () => {
  const { encode, verify } = setup(),
    notification = encode()
  assert.throws(
    () => verify(notification.headers, notification.body + ' '),
    /验证/
  )
  const wrong = encode({ mchid: 'wrong' })
  assert.throws(() => verify(wrong.headers, wrong.body), /商户/)
  assert.throws(
    () =>
      verify(
        { ...notification.headers, 'wechatpay-serial': 'unknown' },
        notification.body
      ),
    /验证/
  )
})
test('Given 缺省附加数据或超限密文 When 验签解密 Then 接受缺省但拒绝超限', () => {
  const { encode, verify } = setup()
  const optional = encode({}, true)
  assert.equal(verify(optional.headers, optional.body).orderId, 'ORDER-1')
  const oversized = encode({ extraDetails: 'x'.repeat(786500) })
  assert.ok(JSON.parse(oversized.body).resource.ciphertext.length > 1048576)
  assert.throws(() => verify(oversized.headers, oversized.body), /验证/)
})
test('Given 过期通知或已签名错误金额 When 验证 Then 拒绝', () => {
  const { encode, verify } = setup(),
    notification = encode()
  assert.throws(
    () =>
      verify(
        { ...notification.headers, 'wechatpay-timestamp': '1' },
        notification.body
      ),
    /验证/
  )
  const wrong = encode({ amount: { total: 1, currency: 'USD' } })
  assert.throws(() => verify(wrong.headers, wrong.body), /无效/)
})
test('Given HTTP付款回调 When 验签成功并重复通知 Then 仅记账一次且篡改被拒绝', async t => {
  const { createService } = require('../../server/service.cjs')
  const { createHttpServer } = require('../../server/http.cjs')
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
  const buyer = { id: 'buyer', role: 'customer' }
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver: { name: '测试', phone: '13800138000', address: '测试地址' },
  })
  const { encode, verify } = setup()
  const server = createHttpServer({
    service,
    authenticate: async () => null,
    verifyPayment: verify,
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    service.close()
  })
  const notification = encode({
    out_trade_no: order.id,
    extraDetails: 'x'.repeat(70000),
  })
  const post = body =>
    fetch(`http://127.0.0.1:${server.address().port}/payment/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...notification.headers },
      body,
    })
  assert.equal((await post(notification.body + ' ')).status, 400)
  assert.equal(service.execute(buyer, 'orders')[0].status, 'pending')
  assert.equal((await post(notification.body)).status, 204)
  assert.equal((await post(notification.body)).status, 204)
  assert.equal(service.execute(buyer, 'orders')[0].status, 'paid')
})
