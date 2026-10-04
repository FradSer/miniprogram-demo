const { BusinessError } = require('../resale/services/errors')
const { createServer } = require('node:http')
const { NOTIFICATION_BODY_LIMIT } = require('./payment-limits.cjs')
function createHttpServer({
  service,
  authenticate,
  login,
  media,
  verifyPayment,
  prepay,
  closePayment,
  queryPayment,
  refund,
  queryRefund,
  imageResponseTimeoutMs = 15000,
}) {
  if (typeof authenticate !== 'function')
    throw new Error('必须提供可信身份验证器')
  const closingRequests = new Set()
  let activeImages = 0
  const server = createServer((request, response) => {
    async function handle() {
      const reply = (status, body) => {
        response.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        })
        response.end(JSON.stringify(body))
      }
      if (
        request.method === 'GET' &&
        media &&
        request.url.startsWith('/media/')
      ) {
        if (activeImages >= 4)
          return reply(503, { error: '图片服务繁忙，请稍后重试' })
        activeImages++
        const deadline = setTimeout(
          () => response.destroy(),
          imageResponseTimeoutMs
        )
        deadline.unref()
        let released = false
        const release = () => {
          if (released) return
          released = true
          clearTimeout(deadline)
          activeImages--
        }
        response.once('finish', release)
        response.once('close', release)
        response.setTimeout(15000, () => response.destroy())
        const bytes = await media.read(request.url.slice(7))
        if (response.destroyed) return
        if (!bytes) return reply(404, { error: '图片不存在' })
        response.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'public, max-age=31536000, immutable',
        })
        return response.end(bytes)
      }
      let uploadActor = null
      if (request.url === '/upload') {
        const match = /^Bearer ([^\s]+)$/.exec(
          request.headers.authorization || ''
        )
        uploadActor = match ? await authenticate(match[1]) : null
        if (!uploadActor) return reply(401, { error: '请先登录' })
        if (uploadActor.role !== 'admin')
          return reply(403, { error: '需要管理员权限' })
        if (!media) return reply(503, { error: '图片服务未配置' })
      }
      if (
        ![
          '/api',
          '/login',
          '/upload',
          '/payment/notify',
          '/payment/prepay',
          '/payment/close',
          '/payment/query',
          '/refund/process',
          '/refund/query',
        ].includes(request.url) ||
        request.method !== 'POST'
      )
        return reply(404, { error: '接口不存在' })
      if (
        !String(request.headers['content-type'] || '').startsWith(
          'application/json'
        )
      )
        return reply(415, { error: '请使用JSON' })
      const chunks = []
      let size = 0
      for await (const chunk of request) {
        size += chunk.length
        if (
          size >
          (request.url === '/upload'
            ? 2800100
            : request.url === '/payment/notify'
              ? NOTIFICATION_BODY_LIMIT
              : 32768)
        )
          return reply(413, { error: '请求过大' })
        chunks.push(chunk)
      }
      const rawBody = Buffer.concat(chunks).toString('utf8')
      if (request.url === '/payment/notify') {
        if (!verifyPayment) return reply(503, { error: '支付回调未配置' })
        let receipt
        try {
          receipt = verifyPayment(request.headers, rawBody)
        } catch {
          return reply(400, { error: '付款通知验证失败' })
        }
        try {
          service.recordPayment(receipt)
        } catch {
          return reply(500, { error: '付款通知尚未处理，请重试' })
        }
        response.writeHead(204, { 'Cache-Control': 'no-store' })
        return response.end()
      }
      let data
      try {
        data = JSON.parse(rawBody)
      } catch {
        return reply(400, { error: 'JSON格式错误' })
      }
      if (request.url === '/upload') {
        try {
          return reply(200, { url: await media.save(data && data.base64) })
        } catch (error) {
          return reply(error instanceof BusinessError ? 400 : 500, {
            error:
              error instanceof BusinessError
                ? error.message
                : '图片服务暂时不可用',
          })
        }
      }
      if (request.url === '/login') {
        if (!login) return reply(503, { error: '微信登录尚未配置' })
        try {
          return reply(200, await login(data && data.code))
        } catch {
          return reply(401, { error: '微信登录失败，请重试' })
        }
      }
      if (
        !data ||
        typeof data !== 'object' ||
        (![
          '/payment/prepay',
          '/payment/close',
          '/payment/query',
          '/refund/process',
          '/refund/query',
        ].includes(request.url) &&
          typeof data.action !== 'string') ||
        (data.input !== undefined &&
          (!data.input ||
            typeof data.input !== 'object' ||
            Array.isArray(data.input)))
      )
        return reply(400, { error: '请求参数无效' })
      const header = request.headers.authorization || ''
      const match = /^Bearer ([^\s]+)$/.exec(header)
      const actor = match ? await authenticate(match[1]) : null
      if (request.url === '/refund/query') {
        if (!actor) return reply(401, { error: '请先登录' })
        if (!queryRefund) return reply(503, { error: '退款查询未配置' })
        try {
          const order = service.refundQueryOrder(actor, data.orderId)
          const result = await queryRefund(order)
          return reply(200, {
            result: service.recordRefundResult(
              order.id,
              order.refund.id,
              result,
              order.refund.version || 0
            ),
          })
        } catch (error) {
          return reply(
            error instanceof BusinessError && /无权/.test(error.message)
              ? 403
              : error instanceof BusinessError
                ? 400
                : 500,
            {
              error:
                error instanceof BusinessError
                  ? error.message
                  : '退款查询尚未确认，请重试',
            }
          )
        }
      }
      if (request.url === '/refund/process') {
        if (!actor) return reply(401, { error: '请先登录' })
        if (actor.role !== 'admin')
          return reply(403, { error: '需要管理员权限' })
        if (!refund) return reply(503, { error: '退款服务未配置' })
        try {
          const order = service.beginRefund(actor, data.orderId)
          const result = await refund(order)
          return reply(200, {
            result: service.recordRefundResult(
              order.id,
              order.refund.id,
              result,
              order.refund.version || 0
            ),
          })
        } catch (error) {
          return reply(error instanceof BusinessError ? 400 : 500, {
            error:
              error instanceof BusinessError
                ? error.message
                : '退款结果尚未确认，请查询核对',
          })
        }
      }
      if (request.url === '/payment/query') {
        if (!actor) return reply(401, { error: '请先登录' })
        if (!queryPayment) return reply(503, { error: '支付查询未配置' })
        try {
          const order = service
            .execute(actor, 'orders')
            .find(
              (item) => item.id === data.orderId && item.ownerId === actor.id
            )
          if (!order) return reply(403, { error: '无权查询此订单' })
          if (order.mode !== 'sales' || !order.paymentInitiated)
            throw new BusinessError('订单未发起付款')
          const result = await queryPayment(order)
          if (result.state === 'SUCCESS') {
            if (result.receipt?.orderId !== order.id)
              throw new BusinessError('付款回执与查询订单不符')
            let paid = service.recordPayment(result.receipt)
            if (paid.status === 'paid')
              paid = service.reconcilePaymentState(order.id, 'SUCCESS')
            return reply(200, { result: paid })
          }
          return reply(200, {
            result: service
              .execute(actor, 'orders')
              .find(
                (item) => item.id === order.id && item.ownerId === actor.id
              ),
          })
        } catch (error) {
          return reply(400, {
            error:
              error instanceof BusinessError
                ? error.message
                : '付款结果尚未确认，请重试',
          })
        }
      }
      if (request.url === '/payment/close') {
        if (!actor) return reply(401, { error: '请先登录' })
        if (!closePayment) return reply(503, { error: '支付关单未配置' })
        const closeKey = JSON.stringify([actor.id, data.orderId])
        if (closingRequests.has(closeKey))
          return reply(409, { error: '支付关单正在处理' })
        closingRequests.add(closeKey)
        try {
          const order = service.beginPaymentClose(actor, data.orderId, {
            retry: true,
          })
          try {
            await closePayment(order)
          } catch (error) {
            if (!queryPayment) throw error
            const result = await queryPayment(order)
            if (result.state === 'SUCCESS') {
              service.recordPayment(result.receipt)
              const paid = service.reconcilePaymentState(order.id, 'SUCCESS')
              return reply(200, { result: paid })
            }
            if (result.state !== 'CLOSED') throw error
          }
          return reply(200, {
            result: service.finishPaymentClose(actor, order.id),
          })
        } catch (error) {
          return reply(
            error instanceof BusinessError && /无权/.test(error.message)
              ? 403
              : 400,
            {
              error:
                error instanceof BusinessError
                  ? error.message
                  : '支付关单尚未确认，请重试',
            }
          )
        } finally {
          closingRequests.delete(closeKey)
        }
      }
      if (request.url === '/payment/prepay') {
        if (!actor) return reply(401, { error: '请先登录' })
        if (!prepay) return reply(503, { error: '支付预下单未配置' })
        try {
          const order = service.preparePayment(actor, data.orderId)
          let result
          try {
            result = await prepay(order)
          } finally {
            service.finishPaymentPreparation(order.id)
          }
          return reply(200, { result })
        } catch (error) {
          return reply(
            error instanceof BusinessError && /无权/.test(error.message)
              ? 403
              : error instanceof BusinessError
                ? 400
                : 500,
            {
              error:
                error instanceof BusinessError
                  ? error.message
                  : '支付服务暂时不可用',
            }
          )
        }
      }
      if (data.action !== 'list' && !actor)
        return reply(401, { error: '请先登录' })
      try {
        return reply(200, {
          result: service.execute(actor, data.action, data.input) || null,
        })
      } catch (error) {
        if (!(error instanceof BusinessError))
          return reply(500, { error: '服务暂时不可用' })
        const status = /无权|管理员/.test(error.message) ? 403 : 400
        return reply(status, { error: error.message })
      }
    }
    handle().catch(() => {
      if (!response.headersSent) {
        response.writeHead(500, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        })
        response.end(JSON.stringify({ error: '服务暂时不可用' }))
      } else response.destroy()
    })
  })
  server.requestTimeout = 30000
  server.headersTimeout = 10000
  server.maxConnections = 64
  return server
}
module.exports = { createHttpServer }
