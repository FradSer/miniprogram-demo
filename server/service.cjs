const { BusinessError } = require('../resale/services/errors')
const { DatabaseSync } = require('node:sqlite')
const { randomUUID } = require('node:crypto')
const { createStore } = require('../resale/services/store')

// actor is supplied by trusted server authentication, never by request JSON.
function createService(filename, seed, { salesMode = false } = {}) {
  const db = new DatabaseSync(filename, { timeout: 5000 })
  db.exec(
    'PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS inventory_state (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL)'
  )
  db.prepare('INSERT OR IGNORE INTO inventory_state(id,body) VALUES(1,?)').run(
    JSON.stringify({
      products: seed,
      orders: [],
      consignments: [],
      sequence: 0,
    })
  )
  const load = () =>
    JSON.parse(
      db.prepare('SELECT body FROM inventory_state WHERE id=1').get().body
    )
  const save = (state) =>
    db
      .prepare('UPDATE inventory_state SET body=? WHERE id=1')
      .run(JSON.stringify(state))
  const administratorActions = new Set([
    'saveProduct',
    'setAvailability',
    'shipOrder',
    'reviewConsignment',
  ])
  const customerActions = new Set([
    'orders',
    'consignments',
    'placeOrder',
    'submitConsignment',
    'cancelOrder',
    'completeOrder',
    'requestRefund',
  ])
  return {
    close() {
      db.close()
    },
    refundRecoveryOrders() {
      return load().orders.filter(
        (order) =>
          order.mode === 'sales' &&
          order.status === 'paid' &&
          order.refund &&
          order.refund.status !== 'requested' &&
          order.refund.status !== 'success'
      )
    },
    // Trusted startup recovery only after a verified RESOURCE_NOT_EXISTS query.
    recoverMissingRefund(id, refundId, expectedVersion) {
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0)
        throw new BusinessError('退款版本无效')
      db.exec('BEGIN IMMEDIATE')
      try {
        const state = load(),
          order = state.orders.find((item) => item.id === id)
        if (
          !order ||
          order.mode !== 'sales' ||
          order.status !== 'paid' ||
          !order.refund ||
          order.refund.id !== refundId ||
          order.refund.status !== 'processing' ||
          !order.refund.submitting ||
          order.refund.platformRefundId
        )
          throw new BusinessError('退款状态不可恢复为待提交')
        if ((order.refund.version || 0) !== expectedVersion)
          throw new BusinessError('退款状态已变化，请重新查询')
        order.refund.version = expectedVersion + 1
        order.refund.status = 'requested'
        order.refund.submitting = false
        save(state)
        db.exec('COMMIT')
        return order
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    refundQueryOrder(actor, id) {
      const order = load().orders.find((item) => item.id === id)
      if (
        !actor ||
        !order ||
        (actor.role !== 'admin' && order.ownerId !== actor.id)
      )
        throw new BusinessError('无权查询此订单退款')
      if (!order.refund || order.refund.status === 'requested')
        throw new BusinessError('退款尚未处理')
      if (order.refund.submitting)
        throw new BusinessError('退款提交处理中，请稍后查询')
      return order
    },
    beginRefund(actor, id) {
      if (!actor || actor.role !== 'admin')
        throw new BusinessError('需要管理员权限')
      db.exec('BEGIN IMMEDIATE')
      try {
        const state = load(),
          order = state.orders.find((item) => item.id === id)
        if (
          !order ||
          order.mode !== 'sales' ||
          order.status !== 'paid' ||
          !order.refund ||
          !['requested', 'processing'].includes(order.refund.status)
        )
          throw new BusinessError('订单当前不可处理退款')
        if (order.refund.submitting) throw new BusinessError('退款请求处理中')
        if (order.refund.status !== 'requested')
          throw new BusinessError('退款已受理，请查询退款结果')
        order.refund.version = (order.refund.version || 0) + 1
        order.refund.submitting = true
        order.refund.status = 'processing'
        save(state)
        db.exec('COMMIT')
        return order
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    // Only a verified platform refund response/query may call this method.
    recordRefundResult(id, refundId, result, expectedVersion) {
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0)
        throw new BusinessError('退款版本无效')
      if (
        !['SUCCESS', 'PROCESSING', 'CLOSED', 'ABNORMAL'].includes(
          result?.status
        ) ||
        typeof result.platformRefundId !== 'string' ||
        !result.platformRefundId
      )
        throw new BusinessError('退款回执无效')
      db.exec('BEGIN IMMEDIATE')
      try {
        const state = load(),
          order = state.orders.find((item) => item.id === id)
        if (
          !order ||
          order.mode !== 'sales' ||
          !order.refund ||
          order.refund.id !== refundId
        )
          throw new BusinessError('退款订单不存在')
        // A response may only replace the state observed before its network request.
        if ((order.refund.version || 0) !== expectedVersion)
          throw new BusinessError('退款状态已变化，请重新查询')
        if (
          order.refund.platformRefundId &&
          order.refund.platformRefundId !== result.platformRefundId
        )
          throw new BusinessError('退款平台回执不符')
        if (order.status === 'refunded') {
          if (result.status !== 'SUCCESS')
            throw new BusinessError('退款状态不可回退')
          db.exec('COMMIT')
          return order
        }
        if (order.status !== 'paid' || order.refund.status === 'requested')
          throw new BusinessError('退款尚未发起处理')
        order.refund.version = (order.refund.version || 0) + 1
        order.refund.platformRefundId = result.platformRefundId
        order.refund.status = result.status.toLowerCase()
        order.refund.submitting = false
        if (result.status === 'SUCCESS') {
          order.status = 'refunded'
          order.refund.completedAt = Date.now()
          state.products.find(
            (product) => product.id === order.productId
          ).status = 'offline'
        }
        save(state)
        db.exec('COMMIT')
        return order
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    // Trusted recovery only, before accepting traffic with exclusive database ownership.
    recoveryOrders() {
      return load().orders.filter(
        (order) =>
          order.mode === 'sales' &&
          ['pending', 'paid'].includes(order.status) &&
          (order.paymentPreparing || order.paymentClosing)
      )
    },
    reconcilePaymentState(id, platformState) {
      if (!['NOTPAY', 'CLOSED', 'SUCCESS', 'NOT_FOUND'].includes(platformState))
        throw new BusinessError('支付状态不可恢复')
      db.exec('BEGIN IMMEDIATE')
      try {
        const state = load()
        const order = state.orders.find((item) => item.id === id)
        if (!order || order.mode !== 'sales')
          throw new BusinessError('付款订单不存在')
        if (
          ['NOT_FOUND', 'NOTPAY'].includes(platformState) &&
          order.paymentClosing
        )
          throw new BusinessError('关单结果尚未确认，需继续核对')
        if (platformState === 'SUCCESS' && order.status !== 'paid')
          throw new BusinessError('付款回执尚未记账')
        if (
          platformState === 'CLOSED' &&
          !['pending', 'cancelled'].includes(order.status)
        )
          throw new BusinessError('本地与平台支付状态矛盾，需核对')
        if (platformState === 'CLOSED' && order.status === 'pending') {
          createStore({ read: () => state, write: save }, []).cancelOrder(id)
        }
        if (
          ['NOTPAY', 'NOT_FOUND'].includes(platformState) &&
          order.status !== 'pending'
        )
          throw new BusinessError('本地支付状态已变化')
        order.paymentPreparing = false
        order.paymentClosing = false
        save(state)
        db.exec('COMMIT')
        return order
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    finishPaymentPreparation(id) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const state = load(),
          order = state.orders.find((item) => item.id === id)
        if (order) {
          order.paymentPreparing = false
          save(state)
        }
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    beginPaymentClose(actor, id, { retry = false } = {}) {
      if (!actor || !actor.id) throw new BusinessError('请先登录')
      db.exec('BEGIN IMMEDIATE')
      try {
        const state = load(),
          order = state.orders.find((item) => item.id === id)
        if (!order || order.ownerId !== actor.id)
          throw new BusinessError('无权关闭此订单')
        if (
          order.mode !== 'sales' ||
          order.status !== 'pending' ||
          !order.paymentInitiated
        )
          throw new BusinessError('订单当前不可关闭支付')
        if (order.paymentPreparing)
          throw new BusinessError('支付请求正在处理，请稍后重试')
        if (order.paymentClosing && !retry)
          throw new BusinessError('支付交易正在关闭')
        order.paymentClosing = true
        save(state)
        db.exec('COMMIT')
        return order
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    // Called only after the trusted payment adapter confirms closure.
    finishPaymentClose(actor, id) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const state = load(),
          order = state.orders.find((item) => item.id === id)
        if (!actor || !order || order.ownerId !== actor.id)
          throw new BusinessError('无权关闭此订单')
        if (order.status !== 'pending' || !order.paymentClosing)
          throw new BusinessError('订单可能已支付，不可取消')
        const store = createStore({ read: () => state, write: save }, [])
        store.cancelOrder(id)
        order.paymentClosing = false
        save(state)
        db.exec('COMMIT')
        return order
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    preparePayment(actor, id) {
      if (!salesMode) throw new BusinessError('演示模式不支持付款')
      if (!actor || !actor.id) throw new BusinessError('请先登录')
      db.exec('BEGIN IMMEDIATE')
      try {
        const state = load(),
          order = state.orders.find((item) => item.id === id)
        if (!order || order.ownerId !== actor.id)
          throw new BusinessError('无权支付此订单')
        if (order.mode !== 'sales' || order.status !== 'pending')
          throw new BusinessError('订单当前不可支付')
        if (order.paymentClosing) throw new BusinessError('支付交易正在关闭')
        if (order.paymentPreparing) throw new BusinessError('支付请求正在处理')
        order.paymentPreparing = true
        order.paymentInitiated = true
        save(state)
        db.exec('COMMIT')
        return order
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    // Only a verified server-side payment adapter may call this method.
    recordPayment({ orderId, total, transactionId, payerId }) {
      if (!salesMode) throw new BusinessError('演示模式不接受付款')
      if (typeof transactionId !== 'string' || !transactionId.trim())
        throw new BusinessError('付款回执无效')
      db.exec('BEGIN IMMEDIATE')
      try {
        const state = load()
        const order = state.orders.find((item) => item.id === orderId)
        if (!order || order.mode !== 'sales')
          throw new BusinessError('付款订单不存在')
        if (total !== order.total) throw new BusinessError('付款金额不符')
        if (payerId !== order.ownerId) throw new BusinessError('付款用户不符')
        if (order.transactionId) {
          if (order.transactionId !== transactionId)
            throw new BusinessError('订单已有不同付款回执')
          db.exec('COMMIT')
          return order
        }
        if (state.orders.some((item) => item.transactionId === transactionId))
          throw new BusinessError('付款回执已归属其他订单')
        if (order.status !== 'pending')
          throw new BusinessError('订单当前不可接受付款，需核对退款')
        order.status = 'paid'
        order.transactionId = transactionId
        order.paidAt = Date.now()
        save(state)
        db.exec('COMMIT')
        return order
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    execute(actor, action, input = {}) {
      if (
        action !== 'list' &&
        !administratorActions.has(action) &&
        !customerActions.has(action)
      )
        throw new BusinessError('未知操作')
      if (
        action !== 'list' &&
        (!actor || typeof actor.id !== 'string' || !actor.id)
      )
        throw new BusinessError('请先登录')
      if (administratorActions.has(action) && actor.role !== 'admin')
        throw new BusinessError('需要管理员权限')
      db.exec('BEGIN IMMEDIATE')
      try {
        const state = load()
        const store = createStore({ read: () => state, write: save }, [])
        let result
        if (action === 'list') {
          result = store
            .list(input)
            .filter(
              (product) =>
                (actor && actor.role === 'admin') ||
                product.status === 'available'
            )
        } else if (action === 'orders' || action === 'consignments') {
          result = store[action]().filter(
            (item) => actor.role === 'admin' || item.ownerId === actor.id
          )
        } else if (action === 'placeOrder' || action === 'submitConsignment') {
          let existing
          if (action === 'submitConsignment' && input.requestId !== undefined) {
            if (
              typeof input.requestId !== 'string' ||
              !/^[A-Za-z0-9_-]{16,128}$/.test(input.requestId)
            )
              throw new BusinessError('寄卖请求编号无效')
            existing = state.consignments.find(
              (entry) =>
                entry.ownerId === actor.id &&
                entry.requestId === input.requestId
            )
            if (
              existing &&
              !['brand', 'title', 'condition', 'phone'].every(
                (field) =>
                  typeof input[field] === 'string' &&
                  existing[field] ===
                    (field === 'phone' ? input[field] : input[field].trim())
              )
            )
              throw new BusinessError('请求编号已用于不同申请内容')
          }
          result =
            existing ||
            (action === 'placeOrder'
              ? store.placeOrder(input.productId, input.receiver)
              : store.submitConsignment(input))
          if (action === 'submitConsignment' && input.requestId !== undefined)
            result.requestId = input.requestId
          result.ownerId = actor.id
          if (action === 'placeOrder') {
            result.mode = salesMode ? 'sales' : 'demo'
            if (salesMode) result.id = randomUUID().replaceAll('-', '')
          }
          save(state)
        } else if (action === 'requestRefund') {
          const order = state.orders.find((item) => item.id === input.id)
          if (!order || order.ownerId !== actor.id)
            throw new BusinessError('无权申请此订单退款')
          if (
            typeof input.reason !== 'string' ||
            !input.reason.trim() ||
            [...input.reason.trim()].length > 200
          )
            throw new BusinessError('请填写200字以内退款原因')
          if (order.mode !== 'sales' || order.status !== 'paid')
            throw new BusinessError('仅已支付未发货订单可申请退款')
          if (order.refund) result = order
          else {
            order.refund = {
              id: randomUUID().replaceAll('-', ''),
              status: 'requested',
              reason: input.reason.trim(),
              requestedAt: Date.now(),
            }
            save(state)
            result = order
          }
        } else if (action === 'cancelOrder' || action === 'completeOrder') {
          const order = state.orders.find((item) => item.id === input.id)
          if (!order || order.ownerId !== actor.id)
            throw new BusinessError('无权操作此订单')
          if (
            action === 'cancelOrder' &&
            order.paymentInitiated &&
            order.status === 'pending'
          )
            throw new BusinessError('支付已发起，需先关闭支付交易再取消')
          if (action === 'cancelOrder' && order.status === 'paid')
            throw new BusinessError('已支付订单需申请退款')
          result = store[action](input.id)
        } else if (action === 'saveProduct') result = store.saveProduct(input)
        else if (action === 'setAvailability') {
          if (typeof input.available !== 'boolean')
            throw new BusinessError('上下架参数无效')
          result = store.setAvailability(input.id, input.available)
        } else if (action === 'shipOrder') {
          const order = state.orders.find((item) => item.id === input.id)
          if (salesMode && order && order.mode !== 'sales')
            throw new BusinessError('销售模式不能发出演示或旧模式订单')
          if (order && order.mode === 'sales') {
            if (order.refund)
              throw new BusinessError('退款申请处理中，不可发货')
            if (order.status !== 'paid')
              throw new BusinessError('订单需完成支付后才能发货')
          }
          result = store.shipOrder(input.id, input.tracking)
        } else if (action === 'reviewConsignment')
          result = store.reviewConsignment(input.id, input.status, input.note)
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }
}
module.exports = { createService }
