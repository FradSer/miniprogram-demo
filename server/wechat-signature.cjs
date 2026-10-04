const { verify } = require('node:crypto')
const { BusinessError } = require('../resale/services/errors')
function createWechatSignatureVerifier({
  publicKeys,
  now = Date.now,
  maxBodyBytes = 65536,
}) {
  if (!(publicKeys instanceof Map) || !publicKeys.size)
    throw new Error('验签配置不完整')
  return (headers, body) => {
    const timestamp = headers['wechatpay-timestamp'],
      nonce = headers['wechatpay-nonce'],
      signature = headers['wechatpay-signature'],
      key = publicKeys.get(headers['wechatpay-serial'])
    if (
      typeof body !== 'string' ||
      Buffer.byteLength(body) > maxBodyBytes ||
      !key ||
      typeof timestamp !== 'string' ||
      !/^\d{1,12}$/.test(timestamp) ||
      Math.abs(now() / 1000 - Number(timestamp)) > 300 ||
      typeof nonce !== 'string' ||
      !nonce ||
      nonce.length > 128 ||
      typeof signature !== 'string' ||
      signature.length > 1024
    )
      throw new BusinessError('付款通知验证失败')
    if (
      !verify(
        'RSA-SHA256',
        Buffer.from(`${timestamp}\n${nonce}\n${body}\n`),
        key,
        Buffer.from(signature, 'base64')
      )
    )
      throw new BusinessError('付款通知验证失败')
  }
}
module.exports = { createWechatSignatureVerifier }
