Page({
  data: {
    orders: [],
    loading: false,
    error: '',
    paying: false,
    acting: false,
    hasSales: false,
    refundReasons: {},
  },
  onShow() {
    return this.refresh()
  },
  async refresh() {
    const requestId = (this.requestId = (this.requestId || 0) + 1)
    this.setData({ orders: [], hasSales: false, loading: true, error: '' })
    try {
      const orders = await getApp().store.orders()
      if (requestId !== this.requestId) return
      this.setData({
        hasSales: orders.some((o) => o.mode === 'sales'),
        orders: orders.map((o) => ({
          ...o,
          priceText: (o.total / 100).toLocaleString('en-US'),
          refundStatusText:
            {
              requested: '申请待处理',
              processing: '平台退款处理中',
              success: '退款成功',
              closed: '退款已关闭，需联系商家核对',
              abnormal: '退款异常，需联系商家核对',
            }[o.refund?.status] || '退款状态待核对',
          statusText: {
            pending: o.mode === 'sales' ? '待付款' : '待确认',
            paid: '已支付，待发货',
            cancelled: '已取消',
            shipped: '已发货',
            completed: '已完成',
            refunded: '已退款',
          }[o.status],
        })),
      })
    } catch (error) {
      if (requestId === this.requestId) {
        this.setData({ error: error.message })
        wx.showToast({ title: error.message, icon: 'none' })
      }
    } finally {
      if (requestId === this.requestId) this.setData({ loading: false })
    }
  },
  async queryPayment(e) {
    if (
      this.data.acting ||
      this.data.paying ||
      this.data.loading ||
      this.data.error
    )
      return
    const order = this.data.orders.find(
      (item) => item.id === e.currentTarget.dataset.id
    )
    if (!order || order.mode !== 'sales' || !order.paymentInitiated) return
    this.setData({ acting: true })
    try {
      await getApp().store.queryPayment(order.id)
      await this.refresh()
    } catch (error) {
      wx.showToast({
        title: error.message || '付款结果尚未确认，请重试',
        icon: 'none',
      })
    } finally {
      this.setData({ acting: false })
    }
  },
  async pay(e) {
    if (
      this.data.paying ||
      this.data.acting ||
      this.data.loading ||
      this.data.error
    )
      return
    this.setData({ paying: true })
    try {
      const params = await getApp().store.prepayOrder(
        e.currentTarget.dataset.id
      )
      await new Promise((resolve, reject) =>
        wx.requestPayment({ ...params, success: resolve, fail: reject })
      )
      try {
        await getApp().store.queryPayment(e.currentTarget.dataset.id)
      } finally {
        await this.refresh()
      }
      wx.showToast({ title: '付款结果以订单更新为准', icon: 'none' })
    } catch (error) {
      if (!String(error.errMsg || '').includes('cancel'))
        wx.showToast({
          title: error.message || '支付未完成，请刷新订单确认',
          icon: 'none',
        })
    } finally {
      this.setData({ paying: false })
    }
  },
  refundInput(e) {
    this.setData({
      ['refundReasons.' + e.currentTarget.dataset.id]: e.detail.value,
    })
  },
  async queryRefund(e) {
    if (
      this.data.acting ||
      this.data.paying ||
      this.data.loading ||
      this.data.error
    )
      return
    const id = e.currentTarget.dataset.id
    const order = this.data.orders.find((item) => item.id === id)
    if (
      !order?.refund ||
      order.refund.status === 'requested' ||
      order.refund.submitting
    )
      return
    this.setData({ acting: true })
    try {
      await getApp().store.queryRefund(id)
      await this.refresh()
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' })
    } finally {
      this.setData({ acting: false })
    }
  },
  async requestRefund(e) {
    if (
      this.data.acting ||
      this.data.paying ||
      this.data.loading ||
      this.data.error
    )
      return
    const id = e.currentTarget.dataset.id
    const order = this.data.orders.find((item) => item.id === id)
    if (
      !order ||
      order.mode !== 'sales' ||
      order.status !== 'paid' ||
      order.refund
    )
      return
    this.setData({ acting: true })
    try {
      await getApp().store.requestRefund(id, this.data.refundReasons[id] || '')
      await this.refresh()
      wx.showToast({ title: '申请已提交，等待处理', icon: 'none' })
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' })
    } finally {
      this.setData({ acting: false })
    }
  },
  copyTracking(e) {
    if (this.data.loading || this.data.error) return
    const order = this.data.orders.find(
      (item) => item.id === e.currentTarget.dataset.id
    )
    if (!order || order.mode !== 'sales' || !order.tracking) return
    const failed = () =>
      wx.showToast({ title: '复制失败，请重试', icon: 'none' })
    try {
      wx.setClipboardData({ data: order.tracking, fail: failed })
    } catch {
      failed()
    }
  },
  complete(e) {
    if (
      this.data.acting ||
      this.data.paying ||
      this.data.loading ||
      this.data.error
    )
      return
    const order = this.data.orders.find(
      (item) => item.id === e.currentTarget.dataset.id
    )
    if (!order) return
    this.setData({ acting: true })
    const sales = order.mode === 'sales'
    try {
      wx.showModal({
        title: sales ? '确认收货' : '确认演示收货',
        content: sales
          ? '请确认已收到商品并核对成色与附件，确认后订单将完成。'
          : '仅更新演示订单。确认继续？',
        success: async (result) => {
          try {
            if (!result.confirm) return
            await getApp().store.completeOrder(e.currentTarget.dataset.id)
            await this.refresh()
          } catch (error) {
            wx.showToast({ title: error.message, icon: 'none' })
          } finally {
            this.setData({ acting: false })
          }
        },
        fail: () => this.setData({ acting: false }),
      })
    } catch (error) {
      this.setData({ acting: false })
      wx.showToast({ title: '确认弹窗未能打开，请重试', icon: 'none' })
    }
  },
  cancel(e) {
    if (
      this.data.acting ||
      this.data.paying ||
      this.data.loading ||
      this.data.error
    )
      return
    const selected = this.data.orders.find(
      (item) => item.id === e.currentTarget.dataset.id
    )
    if (!selected) return
    this.setData({ acting: true })
    try {
      wx.showModal({
        title: selected.mode === 'sales' ? '取消订单' : '取消演示订单',
        content: '取消后商品将恢复可购买状态',
        success: async (result) => {
          try {
            if (!result.confirm) return
            const id = e.currentTarget.dataset.id
            if (selected.paymentInitiated) await getApp().store.closePayment(id)
            else await getApp().store.cancelOrder(id)
            await this.refresh()
          } catch (error) {
            wx.showToast({ title: error.message, icon: 'none' })
          } finally {
            this.setData({ acting: false })
          }
        },
        fail: () => this.setData({ acting: false }),
      })
    } catch (error) {
      this.setData({ acting: false })
      wx.showToast({ title: '确认弹窗未能打开，请重试', icon: 'none' })
    }
  },
})
