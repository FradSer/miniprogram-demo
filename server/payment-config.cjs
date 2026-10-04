const fs = require('node:fs')
const { createPrivateKey, createPublicKey } = require('node:crypto')

function readKeyFile(filename) {
  const fd = fs.openSync(
    filename,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
  )
  try {
    const stat = fs.fstatSync(fd)
    if (
      !stat.isFile() ||
      stat.size > 65536 ||
      stat.mode & 0o077 ||
      (process.getuid && stat.uid !== process.getuid())
    )
      throw new Error('Invalid key file')
    return fs.readFileSync(fd)
  } finally {
    fs.closeSync(fd)
  }
}

function loadPaymentConfig(env) {
  if (!env.SCP_PAYMENT_MODE || env.SCP_PAYMENT_MODE === 'demo') return null
  try {
    if (env.SCP_PAYMENT_MODE !== 'sales') throw new Error('Unknown mode')
    for (const name of [
      'WECHAT_APPID',
      'WECHAT_MCHID',
      'WECHAT_MERCHANT_SERIAL',
      'WECHAT_PUBLIC_KEY_ID',
    ])
      if (typeof env[name] !== 'string' || !env[name].trim())
        throw new Error('Missing identifier')
    const url = new URL(env.WECHAT_NOTIFY_URL)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.hash ||
      env.WECHAT_NOTIFY_URL.length > 255
    )
      throw new Error('Invalid notification URL')
    const privateKey = createPrivateKey(
      readKeyFile(env.WECHAT_PRIVATE_KEY_FILE)
    )
    const publicKey = createPublicKey(readKeyFile(env.WECHAT_PUBLIC_KEY_FILE))
    for (const key of [privateKey, publicKey])
      if (
        key.asymmetricKeyType !== 'rsa' ||
        key.asymmetricKeyDetails.modulusLength < 2048
      )
        throw new Error('Invalid RSA key')
    const apiKey = readKeyFile(env.WECHAT_API_KEY_FILE)
    if (apiKey.length !== 32) throw new Error('Invalid API key')
    return {
      appid: env.WECHAT_APPID,
      mchid: env.WECHAT_MCHID,
      serial: env.WECHAT_MERCHANT_SERIAL,
      privateKey,
      apiKey,
      publicKeys: new Map([[env.WECHAT_PUBLIC_KEY_ID, publicKey]]),
      notifyUrl: env.WECHAT_NOTIFY_URL,
    }
  } catch {
    throw new Error('支付配置无效：请检查模式、标识、回调地址及私有密钥文件')
  }
}
module.exports = { loadPaymentConfig }
