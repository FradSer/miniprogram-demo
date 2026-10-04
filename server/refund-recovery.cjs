// Trusted startup recovery only, with exclusive ownership before listening.
async function recoverRefunds(service, queryRefund, { signal } = {}) {
  const results = []
  for (const order of service.refundRecoveryOrders()) {
    if (signal?.aborted) break
    try {
      if (typeof queryRefund !== 'function')
        throw new Error('Missing refund query')
      const result = await queryRefund(order, { signal })
      if (signal?.aborted) break
      if (result.status === 'NOT_FOUND')
        service.recoverMissingRefund(
          order.id,
          order.refund.id,
          order.refund.version || 0
        )
      else
        service.recordRefundResult(
          order.id,
          order.refund.id,
          result,
          order.refund.version || 0
        )
      results.push({ id: order.id, recovered: true })
    } catch {
      results.push({ id: order.id, recovered: false })
    }
  }
  return results
}
module.exports = { recoverRefunds }
