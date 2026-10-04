Page({
  data: {
    product: null,
    name: '',
    phone: '',
    address: '',
    submitting: false,
    loading: false,
    error: '',
    localDemo: false,
  },
  onLoad(o) {
    this.id = o.id
    this.setData({ localDemo: getApp().mode === 'local' })
    return this.refresh()
  },
  async refresh() {
    if (this.data.submitting) return
    const requestId = (this.requestId = (this.requestId || 0) + 1)
    this.setData({ product: null, loading: true, error: '' })
    try {
      const p = (await getApp().store.list()).find((p) => p.id === this.id)
      if (requestId !== this.requestId) return
      this.setData({
        product: p
          ? { ...p, priceText: (p.price / 100).toLocaleString('en-US') }
          : null,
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
  input(e) {
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value })
  },
  async submit() {
    if (
      this.data.submitting ||
      this.data.loading ||
      this.data.error ||
      this.data.product?.status !== 'available'
    )
      return
    this.setData({ submitting: true })
    try {
      const order = await getApp().store.placeOrder(this.id, this.data)
      wx.showToast({
        title:
          order.mode === 'sales'
            ? '订单已创建，请查看付款状态'
            : '演示订单已提交',
        icon: 'none',
      })
      wx.switchTab({ url: '/pages/orders/orders' })
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' })
    } finally {
      this.setData({ submitting: false })
    }
  },
})
