// Run only with exclusive database ownership before any payment request is accepted.
// queryPayment must verify platform signatures and order identity.
async function recoverPayments(
  service,
  queryPayment,
  { signal, closePayment } = {}
) {
  const results = []
  for (const order of service.recoveryOrders()) {
    if (signal?.aborted) break
    try {
      const result = await queryPayment(order, { signal })
      if (signal?.aborted) break
      if (result.state === 'NOTPAY' && order.paymentClosing) {
        if (!closePayment) throw new Error('恢复关单适配器不可用')
        await closePayment(order, { signal })
        if (signal?.aborted) break
        service.reconcilePaymentState(order.id, 'CLOSED')
        results.push({ id: order.id, recovered: true })
        continue
      }
      if (result.state === 'SUCCESS') service.recordPayment(result.receipt)
      if (['SUCCESS', 'NOTPAY', 'CLOSED', 'NOT_FOUND'].includes(result.state)) {
        service.reconcilePaymentState(order.id, result.state)
        results.push({ id: order.id, recovered: true })
      } else results.push({ id: order.id, recovered: false })
    } catch {
      results.push({ id: order.id, recovered: false })
    }
  }
  return results
}
module.exports = { recoverPayments }
