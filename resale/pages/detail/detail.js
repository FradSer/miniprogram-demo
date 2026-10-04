Page({
  data: {
    product: null,
    favorite: false,
    favoriteError: '',
    loading: false,
    error: '',
    noticeText: '',
    purchaseLabel: '',
  },
  async onLoad(options) {
    try {
      this.id = options.id
    } catch (error) {
      this.setData({ error: error.message })
      wx.showToast({ title: error.message, icon: 'none' })
    }
  },
  onShow() {
    return this.refresh()
  },
  async refresh() {
    const requestId = (this.requestId = (this.requestId || 0) + 1)
    const localDemo = getApp().mode === 'local'
    this.setData({
      product: null,
      loading: true,
      error: '',
      noticeText: localDemo
        ? '演示商品：请核验照片、实物、瑕疵和附件。提交演示订单锁定演示库存。'
        : '请核验实物照片、成色、瑕疵与附件。创建订单后请核对金额与付款状态。',
      purchaseLabel: localDemo ? '提交演示订单' : '前往确认订单',
    })
    try {
      const p = (await getApp().store.list()).find((p) => p.id === this.id)
      if (requestId !== this.requestId) return
      let favorite = false,
        favoriteError = ''
      try {
        const ids = wx.getStorageSync('scp-favorites') || []
        if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string'))
          throw new Error('invalid favorites')
        favorite = ids.includes(this.id)
      } catch {
        favoriteError = '收藏状态未能读取，商品仍可查看，请重试读取商品'
      }
      this.setData({
        product: p
          ? {
              ...p,
              images: p.images || [p.image],
              priceText: (p.price / 100).toLocaleString('en-US'),
            }
          : null,
        favorite,
        favoriteError,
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
  preview(e) {
    if (this.data.loading || this.data.error || !this.data.product) return
    const urls = this.data.product.images
    const index = Number(e.currentTarget.dataset.index)
    if (
      !Array.isArray(urls) ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= urls.length
    )
      return
    const failed = () =>
      wx.showToast({ title: '图片预览失败，请重试', icon: 'none' })
    try {
      wx.previewImage({
        current: urls[index],
        urls: urls.slice(),
        fail: failed,
      })
    } catch {
      failed()
    }
  },
  favorite() {
    let ids
    try {
      ids = wx.getStorageSync('scp-favorites') || []
      if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
        wx.showToast({ title: '收藏记录无效，请先核对本机数据', icon: 'none' })
        return
      }
    } catch {
      wx.showToast({ title: '收藏记录读取失败，请重试', icon: 'none' })
      return
    }
    ids = ids.includes(this.id)
      ? ids.filter((id) => id !== this.id)
      : ids.concat(this.id)
    try {
      wx.setStorageSync('scp-favorites', ids)
      this.setData({ favorite: ids.includes(this.id), favoriteError: '' })
    } catch {
      wx.showToast({ title: '收藏未能保存，请重试', icon: 'none' })
    }
  },
  buy() {
    if (
      this.data.loading ||
      this.data.error ||
      this.data.product?.status !== 'available'
    )
      return
    wx.navigateTo({ url: '/pages/checkout/checkout?id=' + this.id })
  },
})
