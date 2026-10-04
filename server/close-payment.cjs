const { createPaymentRequest } = require('./payment-request.cjs')
const { BusinessError } = require('../resale/services/errors')
function createClosePayment(config) {
  const request = createPaymentRequest(config)
  return async (order, { signal } = {}) => {
    if (
      !order ||
      order.mode !== 'sales' ||
      order.status !== 'pending' ||
      typeof order.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,32}$/.test(order.id)
    )
      throw new BusinessError('订单当前不可关闭支付')
    const response = await request(
      '/v3/pay/transactions/out-trade-no/' + order.id + '/close',
      { mchid: config.mchid },
      'POST',
      { signal }
    )
    if (response.status !== 204)
      throw new BusinessError('支付关单未确认，请刷新订单或重试')
  }
}
module.exports = { createClosePayment }
