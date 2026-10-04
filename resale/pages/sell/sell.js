Page({
  data: {
    brand: '',
    title: '',
    condition: '',
    phone: '',
    applications: [],
    loading: false,
    error: '',
    submitting: false,
    localDemo: false,
  },
  onShow() {
    this.setData({ localDemo: getApp().mode === 'local' })
    return this.refresh()
  },
  async refresh() {
    const requestId = (this.requestId = (this.requestId || 0) + 1)
    this.setData({ applications: [], loading: true, error: '' })
    try {
      const applications = await getApp().store.consignments()
      if (requestId !== this.requestId) return
      this.setData({
        applications: applications.map((entry) => ({
          ...entry,
          statusText: {
            pending: '待评估',
            accepted: '建议寄卖',
            rejected: '暂不接受',
          }[entry.status],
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
  input(e) {
    if (this.data.submitting) return
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value })
  },
  async submit() {
    if (this.data.submitting) return
    this.setData({ submitting: true })
    try {
      const { brand, title, condition, phone } = this.data
      await getApp().store.submitConsignment({ brand, title, condition, phone })
      this.setData({ brand: '', title: '', condition: '', phone: '' })
      await this.refresh()
      wx.showToast({
        title: this.data.localDemo
          ? '演示申请已保存'
          : '申请已提交，等待商家评估',
        icon: 'none',
      })
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' })
    } finally {
      this.setData({ submitting: false })
    }
  },
})
