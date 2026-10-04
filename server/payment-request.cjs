const { sign, randomBytes } = require('node:crypto')
const { BusinessError } = require('../resale/services/errors')
const { createWechatSignatureVerifier } = require('./wechat-signature.cjs')
function createPaymentRequest({
  mchid,
  serial,
  privateKey,
  publicKeys,
  request = fetch,
  now = Date.now,
}) {
  if (!mchid || !serial || !privateKey) throw new Error('支付配置不完整')
  const verifyBody = createWechatSignatureVerifier({ publicKeys, now })
  const signed = message =>
    sign('RSA-SHA256', Buffer.from(message), privateKey).toString('base64')
  return async (endpoint, payload, method = 'POST', { signal } = {}) => {
    const body = method === 'GET' ? '' : JSON.stringify(payload)
    const timestamp = String(Math.floor(now() / 1000)),
      nonce = randomBytes(16).toString('hex')
    const signature = signed(
      `${method}\n${endpoint}\n${timestamp}\n${nonce}\n${body}\n`
    )
    let response
    try {
      response = await request('https://api.mch.weixin.qq.com' + endpoint, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `WECHATPAY2-SHA256-RSA2048 mchid="${mchid}",nonce_str="${nonce}",signature="${signature}",timestamp="${timestamp}",serial_no="${serial}"`,
        },
        body: method === 'GET' ? undefined : body,
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(10000)])
          : AbortSignal.timeout(10000),
        redirect: 'error',
      })
    } catch {
      throw new BusinessError('支付服务暂时不可用')
    }
    const reader = response.body && response.body.getReader()
    let size = 0
    const chunks = []
    try {
      while (reader) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        if (size > 65536) throw new Error('Response too large')
        chunks.push(value)
      }
    } catch {
      if (reader) await reader.cancel()
      throw new BusinessError('支付响应无效')
    } finally {
      if (reader) reader.releaseLock()
    }
    const raw = Buffer.concat(chunks).toString('utf8')
    verifyBody(Object.fromEntries(response.headers), raw)
    return { status: response.status, ok: response.ok, raw }
  }
}
module.exports = { createPaymentRequest }
