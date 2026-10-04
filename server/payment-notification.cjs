const { createDecipheriv } = require('node:crypto')
const { createWechatSignatureVerifier } = require('./wechat-signature.cjs')
const { BusinessError } = require('../resale/services/errors')
const { NOTIFICATION_BODY_LIMIT } = require('./payment-limits.cjs')
function createPaymentNotificationVerifier({
  appid,
  mchid,
  apiKey,
  publicKeys,
  now = Date.now,
}) {
  if (
    !appid ||
    !mchid ||
    !Buffer.isBuffer(apiKey) ||
    apiKey.length !== 32 ||
    !(publicKeys instanceof Map) ||
    !publicKeys.size
  )
    throw new Error('付款通知配置不完整')
  const verifyBody = createWechatSignatureVerifier({
    publicKeys,
    now,
    maxBodyBytes: NOTIFICATION_BODY_LIMIT,
  })
  return (headers, body) => {
    verifyBody(headers, body)
    let data
    try {
      const notification = JSON.parse(body),
        resource = notification.resource
      if (
        notification.event_type !== 'TRANSACTION.SUCCESS' ||
        !resource ||
        resource.algorithm !== 'AEAD_AES_256_GCM' ||
        resource.original_type !== 'transaction' ||
        typeof resource.nonce !== 'string' ||
        typeof resource.ciphertext !== 'string' ||
        resource.ciphertext.length > 1048576 ||
        (resource.associated_data !== undefined &&
          typeof resource.associated_data !== 'string')
      )
        throw new Error('Invalid resource')
      const encrypted = Buffer.from(resource.ciphertext, 'base64')
      if (encrypted.length <= 16) throw new Error('Invalid ciphertext')
      const decipher = createDecipheriv('aes-256-gcm', apiKey, resource.nonce)
      decipher.setAAD(Buffer.from(resource.associated_data || ''))
      decipher.setAuthTag(encrypted.subarray(-16))
      data = JSON.parse(
        Buffer.concat([
          decipher.update(encrypted.subarray(0, -16)),
          decipher.final(),
        ]).toString('utf8')
      )
    } catch {
      throw new BusinessError('付款通知验证失败')
    }
    if (data.appid !== appid || data.mchid !== mchid)
      throw new BusinessError('付款通知商户不符')
    if (
      data.trade_state !== 'SUCCESS' ||
      !data.amount ||
      data.amount.currency !== 'CNY' ||
      !Number.isSafeInteger(data.amount.total) ||
      data.amount.total <= 0 ||
      !data.payer ||
      typeof data.payer.openid !== 'string' ||
      !data.payer.openid ||
      typeof data.out_trade_no !== 'string' ||
      !data.out_trade_no ||
      typeof data.transaction_id !== 'string' ||
      !data.transaction_id
    )
      throw new BusinessError('付款通知交易数据无效')
    return {
      orderId: data.out_trade_no,
      total: data.amount.total,
      payerId: data.payer.openid,
      transactionId: data.transaction_id,
    }
  }
}
module.exports = { createPaymentNotificationVerifier }
