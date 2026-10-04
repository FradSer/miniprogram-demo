const { BusinessError } = require('../resale/services/errors')
function parseRefundResult(order, raw) {
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    throw new BusinessError('退款响应无效')
  }
  if (
    !data ||
    data.out_refund_no !== order.refund.id ||
    data.transaction_id !== order.transactionId ||
    data.out_trade_no !== order.id ||
    typeof data.refund_id !== 'string' ||
    !data.refund_id ||
    data.amount?.total !== order.total ||
    data.amount?.refund !== order.total ||
    data.amount?.currency !== 'CNY' ||
    !['SUCCESS', 'PROCESSING', 'CLOSED', 'ABNORMAL'].includes(data.status)
  )
    throw new BusinessError('退款响应与订单不匹配')
  return { status: data.status, platformRefundId: data.refund_id }
}
module.exports = { parseRefundResult }
