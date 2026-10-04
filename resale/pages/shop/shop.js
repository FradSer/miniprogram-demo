Page({
  data: {
    products: [],
    query: '',
    noticeText: '',
    category: '',
    favoritesOnly: false,
    sortIndex: 0,
    sortOptions: ['推荐顺序', '价格从低到高', '价格从高到低'],
    categories: ['全部', '包袋', '腕表', '珠宝', '鞋履'],
  },
  onShow() {
    return this.refresh()
  },
  async refresh() {
    const requestId = (this.requestId = (this.requestId || 0) + 1)
    this.setData({
      loading: true,
      error: '',
      noticeText:
        getApp().mode === 'local'
          ? '演示商城：商品为样例，插图非实物照片，不提供真实支付或鉴定承诺。'
          : '请核验商品照片与成色说明，商品状态和成交金额以订单页为准。',
    })
    try {
      const favoriteIds = this.data.favoritesOnly
        ? wx.getStorageSync('scp-favorites') || []
        : []
      if (
        !Array.isArray(favoriteIds) ||
        favoriteIds.some((id) => typeof id !== 'string')
      )
        throw new Error('收藏记录无效，请先核对本机数据')
      const products = (
        await getApp().store.list({
          query: this.data.query,
          category: this.data.category,
        })
      )
        .filter(
          (p) =>
            p.status === 'available' &&
            (!this.data.favoritesOnly || favoriteIds.includes(p.id))
        )
        .map((p) => ({
          ...p,
          priceText: (p.price / 100).toLocaleString('en-US'),
        }))
      if (this.data.sortIndex === 1) products.sort((a, b) => a.price - b.price)
      if (this.data.sortIndex === 2) products.sort((a, b) => b.price - a.price)
      if (requestId === this.requestId)
        this.setData({ products, loading: false })
    } catch (error) {
      if (requestId === this.requestId) {
        this.setData({ error: error.message, loading: false })
        wx.showToast({ title: error.message, icon: 'none' })
      }
    }
  },
  toggleFavorites() {
    this.setData({ favoritesOnly: !this.data.favoritesOnly })
    return this.refresh()
  },
  sort(e) {
    this.setData({ sortIndex: Number(e.detail.value) })
    return this.refresh()
  },
  search(e) {
    this.setData({ query: e.detail.value })
    return this.refresh()
  },
  clear() {
    this.setData({ query: '' })
    return this.refresh()
  },
  filter(e) {
    this.setData({
      category:
        e.currentTarget.dataset.category === '全部'
          ? ''
          : e.currentTarget.dataset.category,
    })
    return this.refresh()
  },
  open(e) {
    wx.navigateTo({
      url: '/pages/detail/detail?id=' + e.currentTarget.dataset.id,
    })
  },
})
