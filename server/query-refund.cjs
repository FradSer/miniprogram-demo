const { createPaymentRequest } = require('./payment-request.cjs')
const { parseRefundResult } = require('./refund-result.cjs')
const { BusinessError } = require('../resale/services/errors')
function createQueryRefund(config) {
  const request = createPaymentRequest(config)
  return async (order, { signal } = {}) => {
    if (
      !order ||
      order.mode !== 'sales' ||
      !order.refund ||
      typeof order.refund.id !== 'string' ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(order.refund.id)
    )
      throw new BusinessError('订单当前不可查询退款')
    const response = await request(
      '/v3/refund/domestic/refunds/' + order.refund.id,
      undefined,
      'GET',
      { signal }
    )
    if (!response.ok) {
      let error
      try {
        error = JSON.parse(response.raw)
      } catch {}
      if (response.status === 404 && error?.code === 'RESOURCE_NOT_EXISTS')
        return { status: 'NOT_FOUND' }
      throw new BusinessError('退款查询暂时未确认')
    }
    const result = parseRefundResult(order, response.raw)
    if (
      order.refund.platformRefundId &&
      result.platformRefundId !== order.refund.platformRefundId
    )
      throw new BusinessError('退款平台回执不匹配')
    return result
  }
}
module.exports = { createQueryRefund }
