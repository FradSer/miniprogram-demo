const { sign, randomBytes } = require('node:crypto')
const { BusinessError } = require('../resale/services/errors')
const { createPaymentRequest } = require('./payment-request.cjs')
function createPrepay({
  appid,
  mchid,
  serial,
  privateKey,
  publicKeys,
  notifyUrl,
  request = fetch,
  now = Date.now,
}) {
  if (
    !appid ||
    !mchid ||
    !serial ||
    !privateKey ||
    !/^https:\/\//.test(notifyUrl)
  )
    throw new Error('预下单配置不完整')
  const paymentRequest = createPaymentRequest({
    mchid,
    serial,
    privateKey,
    publicKeys,
    request,
    now,
  })
  const signed = message =>
    sign('RSA-SHA256', Buffer.from(message), privateKey).toString('base64')
  return async order => {
    if (
      !order ||
      order.mode !== 'sales' ||
      order.status !== 'pending' ||
      typeof order.id !== 'string' ||
      !/^[A-Za-z0-9_-]{6,32}$/.test(order.id) ||
      typeof order.title !== 'string' ||
      !order.title.trim() ||
      !Number.isSafeInteger(order.total) ||
      order.total <= 0 ||
      typeof order.ownerId !== 'string' ||
      !order.ownerId
    )
      throw new BusinessError('订单当前不可支付')
    const endpoint = '/v3/pay/transactions/jsapi'
    const body = JSON.stringify({
      appid,
      mchid,
      description: [...order.title.trim()].slice(0, 127).join(''),
      out_trade_no: order.id,
      notify_url: notifyUrl,
      amount: { total: order.total, currency: 'CNY' },
      payer: { openid: order.ownerId },
    })
    const response = await paymentRequest(endpoint, JSON.parse(body))
    if (!response.ok) throw new BusinessError('支付预下单失败，请重试')
    const raw = response.raw
    let data
    try {
      data = JSON.parse(raw)
    } catch {
      throw new BusinessError('支付响应无效')
    }
    if (
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      typeof data.prepay_id !== 'string' ||
      !data.prepay_id ||
      data.prepay_id.length > 64
    )
      throw new BusinessError('支付响应无效')
    const timeStamp = String(Math.floor(now() / 1000)),
      nonceStr = randomBytes(16).toString('hex'),
      packageValue = 'prepay_id=' + data.prepay_id
    return {
      timeStamp,
      nonceStr,
      package: packageValue,
      signType: 'RSA',
      paySign: signed(`${appid}\n${timeStamp}\n${nonceStr}\n${packageValue}\n`),
    }
  }
}
module.exports = { createPrepay }
