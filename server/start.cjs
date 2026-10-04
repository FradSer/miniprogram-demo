const path = require('node:path')
const fs = require('node:fs')
const { createService } = require('./service.cjs')
const { createAuth, createWechatExchange } = require('./auth.cjs')
const { createHttpServer } = require('./http.cjs')
const { createMedia } = require('./media.cjs')
const { acquireRuntimeLock } = require('./runtime-lock.cjs')
const { recoverPayments } = require('./payment-recovery.cjs')
const { recoverRefunds } = require('./refund-recovery.cjs')
const { loadPaymentConfig } = require('./payment-config.cjs')
const { createPayments } = require('./payments.cjs')
function start(env = process.env, { payments = null } = {}) {
  if (
    payments &&
    ![
      'query',
      'prepay',
      'closePayment',
      'verifyPayment',
      'refund',
      'queryRefund',
    ].every((key) => typeof payments[key] === 'function')
  )
    throw new Error('可信支付适配器不完整')
  const exchangeCode = createWechatExchange({
    appid: env.WECHAT_APPID,
    secret: env.WECHAT_APP_SECRET,
  })
  const filename = env.SCP_DATABASE
    ? path.resolve(env.SCP_DATABASE)
    : path.join(__dirname, 'data/resale.db')
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 })
  const releaseLock = acquireRuntimeLock(filename)
  let service, auth
  const recoveryController = new AbortController()
  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    recoveryController.abort()
    try {
      if (service) service.close()
    } finally {
      try {
        if (auth) auth.close()
      } finally {
        releaseLock()
      }
    }
  }
  try {
    service = createService(filename, [], { salesMode: Boolean(payments) })
    auth = createAuth({
      filename,
      exchangeCode,
      adminIds: (env.SCP_ADMIN_OPENIDS || '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    })
    fs.chmodSync(filename, 0o600)
    const server = createHttpServer({
      service,
      media: env.SCP_PUBLIC_ORIGIN
        ? createMedia({
            directory: path.join(path.dirname(filename), 'media'),
            publicBaseUrl: env.SCP_PUBLIC_ORIGIN,
          })
        : null,
      authenticate: (token) => auth.authenticate(token),
      login: (code) => auth.login(code),
      prepay: payments?.prepay,
      closePayment: payments?.closePayment,
      queryPayment: payments?.query,
      verifyPayment: payments?.verifyPayment,
      refund: payments?.refund,
      queryRefund: payments?.queryRefund,
    })
    server.once('close', cleanup)
    server.once('error', cleanup)
    server.ready = new Promise((resolve) => {
      const ready = () => {
        detach()
        resolve(true)
      }
      const failed = () => {
        detach()
        resolve(false)
      }
      const detach = () => {
        server.removeListener('listening', ready)
        server.removeListener('error', failed)
        server.removeListener('close', failed)
      }
      server.once('listening', ready)
      server.once('error', failed)
      server.once('close', failed)
    })
    const listen = () => {
      if (!cleaned)
        server.listen(Number(env.PORT || 8787), env.SCP_BIND || '127.0.0.1')
    }
    if (payments) {
      recoverPayments(service, payments.query, {
        closePayment: payments.closePayment,
        signal: recoveryController.signal,
      })
        .then(async (results) => {
          if (cleaned) return
          if (results.some((result) => !result.recovered))
            throw new Error('存在未恢复支付订单')
          const refunds = await recoverRefunds(service, payments.queryRefund, {
            signal: recoveryController.signal,
          })
          if (cleaned) return
          if (refunds.some((result) => !result.recovered))
            throw new Error('存在未恢复退款订单')
          listen()
        })
        .catch((error) => {
          if (!cleaned) server.emit('error', error)
        })
    } else listen()
    return server
  } catch (error) {
    cleanup()
    throw error
  }
}
if (require.main === module) {
  try {
    const config = loadPaymentConfig(process.env)
    const server = start(process.env, {
      payments: config ? createPayments(config) : null,
    })
    server.once('error', () => {
      process.stderr.write('服务监听失败：请检查监听地址和端口\n')
      process.exitCode = 1
    })
    for (const signal of ['SIGINT', 'SIGTERM'])
      process.once(signal, () => server.close())
  } catch {
    process.stderr.write('服务启动失败：请检查服务端微信配置和数据库权限\n')
    process.exitCode = 1
  }
}
module.exports = { start }
