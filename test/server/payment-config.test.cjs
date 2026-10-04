const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  crypto = require('node:crypto')
const { loadPaymentConfig } = require('../../server/payment-config.cjs')
test('Given 缺省或错误支付模式 When 加载配置 Then 缺省演示且拒绝未知模式', () => {
  assert.equal(loadPaymentConfig({}), null)
  assert.throws(() => loadPaymentConfig({ SCP_PAYMENT_MODE: 'sale' }), /配置/)
  assert.throws(() => loadPaymentConfig({ SCP_PAYMENT_MODE: 'sales' }), /配置/)
})
test('Given 临时商户密钥文件 When 加载销售配置 Then 校验文件与密钥且拒绝共享权限', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-payment-config-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const privatePath = path.join(dir, 'private.pem'),
    publicPath = path.join(dir, 'public.pem'),
    apiPath = path.join(dir, 'api-key')
  fs.writeFileSync(
    privatePath,
    keys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    { mode: 0o600 }
  )
  fs.writeFileSync(
    publicPath,
    keys.publicKey.export({ type: 'spki', format: 'pem' }),
    { mode: 0o600 }
  )
  fs.writeFileSync(apiPath, crypto.randomBytes(32), { mode: 0o600 })
  const env = {
    SCP_PAYMENT_MODE: 'sales',
    WECHAT_APPID: 'app',
    WECHAT_MCHID: 'merchant',
    WECHAT_MERCHANT_SERIAL: 'cert',
    WECHAT_PRIVATE_KEY_FILE: privatePath,
    WECHAT_PUBLIC_KEY_FILE: publicPath,
    WECHAT_API_KEY_FILE: apiPath,
    WECHAT_PUBLIC_KEY_ID: 'platform',
    WECHAT_NOTIFY_URL: 'https://example.test/payment/notify',
  }
  const config = loadPaymentConfig(env)
  assert.equal(config.apiKey.length, 32)
  assert.equal(config.privateKey.asymmetricKeyType, 'rsa')
  assert.equal(config.publicKeys.size, 1)
  fs.chmodSync(apiPath, 0o644)
  assert.throws(() => loadPaymentConfig(env), /配置/)
  fs.chmodSync(apiPath, 0o600)
  assert.throws(
    () =>
      loadPaymentConfig({
        ...env,
        WECHAT_NOTIFY_URL: 'https://user:pass@example.test/notify',
      }),
    /配置/
  )
})
