const { parseRefundResult } = require('./refund-result.cjs')
const { createPaymentRequest } = require('./payment-request.cjs')
const { BusinessError } = require('../resale/services/errors')
function createRefund(config) {
  const request = createPaymentRequest(config)
  return async order => {
    if (
      !order ||
      order.mode !== 'sales' ||
      order.status !== 'paid' ||
      typeof order.transactionId !== 'string' ||
      !order.transactionId ||
      !Number.isSafeInteger(order.total) ||
      order.total <= 0 ||
      !order.refund ||
      !['requested', 'processing'].includes(order.refund.status) ||
      typeof order.refund.id !== 'string' ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(order.refund.id) ||
      typeof order.refund.reason !== 'string' ||
      !order.refund.reason.trim()
    )
      throw new BusinessError('订单当前不可退款')
    let reason = ''
    for (const character of order.refund.reason.trim()) {
      if (Buffer.byteLength(reason + character) > 80) break
      reason += character
    }
    const response = await request('/v3/refund/domestic/refunds', {
      transaction_id: order.transactionId,
      out_refund_no: order.refund.id,
      reason,
      amount: { total: order.total, refund: order.total, currency: 'CNY' },
    })
    if (!response.ok) throw new BusinessError('退款申请暂时未确认')
    return parseRefundResult(order, response.raw)
  }
}
module.exports = { createRefund }
