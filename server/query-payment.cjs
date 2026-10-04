const { BusinessError } = require('../resale/services/errors')
const { createPaymentRequest } = require('./payment-request.cjs')

function createQueryPayment(config) {
  const request = createPaymentRequest(config)
  return async (order, { signal } = {}) => {
    if (order.mode !== 'sales' || !/^[A-Za-z0-9_-]{1,32}$/.test(order.id))
      throw new BusinessError('订单不可查询支付')
    const response = await request(
      `/v3/pay/transactions/out-trade-no/${order.id}?mchid=${encodeURIComponent(config.mchid)}`,
      undefined,
      'GET',
      { signal }
    )
    if (!response.ok) {
      let error
      try {
        error = JSON.parse(response.raw)
      } catch {}
      if (response.status === 404 && error?.code === 'ORDER_NOT_EXIST')
        return { state: 'NOT_FOUND' }
      throw new BusinessError('支付查询暂时不可用')
    }
    let value
    try {
      value = JSON.parse(response.raw)
    } catch {
      throw new BusinessError('支付查询响应无效')
    }
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      value.appid !== config.appid ||
      value.mchid !== config.mchid ||
      value.out_trade_no !== order.id ||
      ![
        'SUCCESS',
        'REFUND',
        'NOTPAY',
        'CLOSED',
        'REVOKED',
        'USERPAYING',
        'PAYERROR',
      ].includes(value.trade_state)
    )
      throw new BusinessError('支付查询响应无效')
    if (value.trade_state !== 'SUCCESS') {
      if (
        (value.amount?.total !== undefined &&
          value.amount.total !== order.total) ||
        (value.amount?.currency !== undefined &&
          value.amount.currency !== 'CNY') ||
        (value.payer?.openid !== undefined &&
          value.payer.openid !== order.ownerId)
      )
        throw new BusinessError('支付查询与订单不匹配')
      return { state: value.trade_state }
    }
    if (
      value.amount?.currency !== 'CNY' ||
      !Number.isSafeInteger(value.amount?.total) ||
      value.amount.total !== order.total ||
      value.payer?.openid !== order.ownerId ||
      typeof value.transaction_id !== 'string' ||
      !value.transaction_id
    )
      throw new BusinessError('支付查询与订单不匹配')
    return {
      state: 'SUCCESS',
      receipt: {
        orderId: order.id,
        total: value.amount.total,
        payerId: value.payer.openid,
        transactionId: value.transaction_id,
      },
    }
  }
}
module.exports = { createQueryPayment }
