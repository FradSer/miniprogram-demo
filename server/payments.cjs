const { createPrepay } = require('./prepay.cjs')
const { createQueryPayment } = require('./query-payment.cjs')
const { createClosePayment } = require('./close-payment.cjs')
const {
  createPaymentNotificationVerifier,
} = require('./payment-notification.cjs')

const { createRefund } = require('./refund.cjs')
const { createQueryRefund } = require('./query-refund.cjs')

// Trusted composition only; construction never sends a payment request.
function createPayments(config) {
  return {
    prepay: createPrepay(config),
    query: createQueryPayment(config),
    closePayment: createClosePayment(config),
    verifyPayment: createPaymentNotificationVerifier(config),
    refund: createRefund(config),
    queryRefund: createQueryRefund(config),
  }
}
module.exports = { createPayments }
