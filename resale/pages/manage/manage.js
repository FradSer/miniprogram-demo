Page({
  data: {
    products: [],
    visibleProducts: [],
    inventoryStatus: 'all',
    inventoryCounts: { available: 0, offline: 0, reserved: 0, sold: 0 },
    authorized: false,
    loading: false,
    localDemo: true,
    noticeText: '',
    uploading: false,
    saving: false,
    reviewing: false,
    toggling: false,
    shipping: false,
    refundBusy: false,
    form: { category: '包袋' },
    editorOpen: false,
    categories: ['包袋', '腕表', '珠宝', '鞋履'],
    consignments: [],
    orders: [],
    refundOrders: [],
    tracking: {},
    notes: {},
  },
  onShow() {
    return this.refresh()
  },
  async refresh() {
    const requestId = (this.refreshRequestId || 0) + 1
    this.refreshRequestId = requestId
    this.editRequestId = (this.editRequestId || 0) + 1
    const localDemo = getApp().mode !== 'server'
    this.setData({
      authorized: false,
      loading: true,
      error: '',
      localDemo,
      noticeText: localDemo
        ? '本机演示管理：修改仅保存在当前设备，不产生真实付款或物流。新商品默认下架。'
        : '新商品默认下架。上架前请核对实物照片、成色、瑕疵、附件与价格；寄卖评估结果会显示给申请人。',
      products: [],
      visibleProducts: [],
      inventoryCounts: { available: 0, offline: 0, reserved: 0, sold: 0 },
      orders: [],
      consignments: [],
      refundOrders: [],
    })
    try {
      if (getApp().mode === 'server') {
        const session = await getApp().store.login()
        if (requestId !== this.refreshRequestId) return
        if (session.role !== 'admin') throw new Error('需要管理员权限')
      }
      const orders = await getApp().store.orders()
      const products = await getApp().store.list()
      const consignments = await getApp().store.consignments()
      if (requestId !== this.refreshRequestId) return
      const formattedProducts = products.map((p) => ({
        ...p,
        priceText: (p.price / 100).toLocaleString('en-US'),
        statusText: {
          available: '在售',
          offline: '已下架',
          reserved: '订单锁定',
          sold: '已售出',
        }[p.status],
      }))
      this.setData({
        authorized: true,
        inventoryCounts: {
          available: products.filter((p) => p.status === 'available').length,
          offline: products.filter((p) => p.status === 'offline').length,
          reserved: products.filter((p) => p.status === 'reserved').length,
          sold: products.filter((p) => p.status === 'sold').length,
        },
        products: formattedProducts,
        visibleProducts:
          this.data.inventoryStatus === 'all'
            ? formattedProducts
            : formattedProducts.filter(
                (p) => p.status === this.data.inventoryStatus
              ),
        consignments: consignments.map((entry) => ({
          ...entry,
          statusText: {
            pending: '待评估',
            accepted: '建议寄卖',
            rejected: '暂不接受',
          }[entry.status],
        })),
        refundOrders: orders.filter(
          (order) =>
            order.mode === 'sales' &&
            order.refund &&
            order.refund.status !== 'success'
        ),
        orders: orders.filter((order) =>
          order.mode === 'sales'
            ? order.status === 'paid' && !order.refund
            : order.status === 'pending'
        ),
      })
    } catch (error) {
      if (requestId !== this.refreshRequestId) return
      this.setData({ error: error.message })
      wx.showToast({ title: error.message, icon: 'none' })
    } finally {
      if (requestId === this.refreshRequestId) this.setData({ loading: false })
    }
  },
  previewProduct(e) {
    if (this.data.loading || this.data.error) return
    const product = this.data.products.find(
      (item) => item.id === e.currentTarget.dataset.id
    )
    if (!product) return
    const urls = product.images?.length
      ? product.images.slice()
      : product.image
        ? [product.image]
        : []
    if (!urls.length) return
    const failed = () =>
      wx.showToast({ title: '图片预览失败，请重试', icon: 'none' })
    try {
      wx.previewImage({ current: urls[0], urls, fail: failed })
    } catch {
      failed()
    }
  },
  filterInventory(e) {
    const status = e.currentTarget.dataset.status
    if (!['all', 'available', 'offline', 'reserved', 'sold'].includes(status))
      return
    this.setData({
      inventoryStatus: status,
      visibleProducts:
        status === 'all'
          ? this.data.products
          : this.data.products.filter((p) => p.status === status),
    })
  },
  async upload() {
    if (this.data.uploading || this.data.saving) return
    if (getApp().mode !== 'server') {
      wx.showToast({ title: '图片上传需要联机模式', icon: 'none' })
      return
    }
    this.editRequestId = (this.editRequestId || 0) + 1
    this.setData({ uploading: true })
    try {
      const result = await new Promise((resolve, reject) =>
        wx.chooseMedia({
          count: 1,
          mediaType: ['image'],
          success: resolve,
          fail: reject,
        })
      )
      const file = result.tempFiles[0]
      if (file.size > 2097152) throw new Error('图片大小最多2MB')
      const read = await new Promise((resolve, reject) =>
        wx.getFileSystemManager().readFile({
          filePath: file.tempFilePath,
          encoding: 'base64',
          success: resolve,
          fail: reject,
        })
      )
      const urls = (this.data.form.imageUrls || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
      if (urls.length >= 9) throw new Error('最多9张图片')
      const url = await getApp().store.uploadImage(read.data)
      this.setData({ 'form.imageUrls': urls.concat(url).join('\n') })
    } catch (error) {
      if (!String(error.errMsg || '').includes('cancel'))
        wx.showToast({ title: error.message || '图片上传失败', icon: 'none' })
    } finally {
      this.setData({ uploading: false })
    }
  },
  input(e) {
    this.editRequestId = (this.editRequestId || 0) + 1
    this.setData({ ['form.' + e.currentTarget.dataset.field]: e.detail.value })
  },
  category(e) {
    this.editRequestId = (this.editRequestId || 0) + 1
    this.setData({
      'form.category': this.data.categories[Number(e.detail.value)],
    })
  },
  async edit(e) {
    if (this.data.saving || this.data.uploading) return
    const requestId = (this.editRequestId = (this.editRequestId || 0) + 1)
    try {
      const p = (await getApp().store.list()).find(
        (p) => p.id === e.currentTarget.dataset.id
      )
      if (requestId !== this.editRequestId) return
      if (!p) throw new Error('商品不存在，请刷新库存')
      this.setData({
        editorOpen: true,
        form: {
          ...p,
          priceYuan: String(p.price / 100),
          imageUrls: (p.images || [p.image])
            .filter((url) => url.startsWith('https://'))
            .join('\n'),
        },
      })
      wx.pageScrollTo({ scrollTop: 0 })
    } catch (error) {
      if (requestId !== this.editRequestId) return
      this.setData({ error: error.message })
      wx.showToast({ title: error.message, icon: 'none' })
    }
  },
  newProduct() {
    if (this.data.saving || this.data.uploading) return
    this.editRequestId = (this.editRequestId || 0) + 1
    this.setData({ form: { category: '包袋' }, editorOpen: true })
    wx.pageScrollTo({ scrollTop: 0 })
  },
  reset() {
    if (this.data.saving || this.data.uploading) return
    this.editRequestId = (this.editRequestId || 0) + 1
    this.setData({ form: { category: '包袋' }, editorOpen: false })
  },
  async save() {
    if (this.data.saving || this.data.uploading) return
    this.editRequestId = (this.editRequestId || 0) + 1
    this.setData({ saving: true })
    try {
      const f = this.data.form
      const raw = String(f.priceYuan || '')
      if (!/^\d+(\.\d{1,2})?$/.test(raw)) throw new Error('价格最多两位小数')
      await getApp().store.saveProduct({
        ...f,
        price: Math.round(Number(raw) * 100),
        ...(f.imageUrls && f.imageUrls.trim()
          ? { images: f.imageUrls.split(/\s+/).filter(Boolean) }
          : {}),
      })
      this.setData({ form: { category: '包袋' }, editorOpen: false })
      await this.refresh()
      wx.showToast({ title: '已保存', icon: 'none' })
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' })
    } finally {
      this.setData({ saving: false })
    }
  },
  trackingInput(e) {
    this.setData({
      ['tracking.' + e.currentTarget.dataset.id]: e.detail.value,
    })
  },
  noteInput(e) {
    this.setData({ ['notes.' + e.currentTarget.dataset.id]: e.detail.value })
  },
  ship(e) {
    if (this.data.shipping) return
    const id = e.currentTarget.dataset.id
    const order = this.data.orders.find((item) => item.id === id)
    if (!order) return
    this.setData({ shipping: true })
    const sales = order.mode === 'sales'
    const tracking = this.data.tracking[id]
    try {
      wx.showModal({
        title: sales ? '确认发货' : '演示发货',
        content: sales
          ? `订单：${id}\n物流单号：${tracking || '未填写'}\n请确认商品已交付物流且单号准确，确认后买家可查看物流单号。`
          : '仅改变演示订单状态，不产生真实物流或付款。确认继续？',
        success: async (result) => {
          try {
            if (!result.confirm) return
            await getApp().store.shipOrder(id, tracking)
            await this.refresh()
          } catch (error) {
            wx.showToast({ title: error.message, icon: 'none' })
          } finally {
            this.setData({ shipping: false })
          }
        },
        fail: () => this.setData({ shipping: false }),
      })
    } catch {
      this.setData({ shipping: false })
      wx.showToast({ title: '发货确认未能打开，请重试', icon: 'none' })
    }
  },
  async review(e) {
    if (this.data.reviewing) return
    this.setData({ reviewing: true })
    const { id, status } = e.currentTarget.dataset
    try {
      await getApp().store.reviewConsignment(id, status, this.data.notes[id])
      await this.refresh()
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' })
    } finally {
      this.setData({ reviewing: false })
    }
  },
  processRefund(e) {
    if (this.data.refundBusy) return
    const id = e.currentTarget.dataset.id
    const order = this.data.refundOrders.find((item) => item.id === id)
    if (!order || order.refund.status !== 'requested') return
    this.setData({ refundBusy: true })
    const modalFailed = () => {
      this.setData({ refundBusy: false })
      wx.showToast({ title: '无法打开退款确认，请重试', icon: 'none' })
    }
    try {
      wx.showModal({
        title: '确认原路退款',
        content: `订单 ${id}，全额 ¥${(order.total / 100).toFixed(2)}。确认后向支付平台提交退款，到账以查询结果为准。`,
        success: async (result) => {
          try {
            if (!result.confirm) return
            await getApp().store.processRefund(id)
            await this.refresh()
            wx.showToast({ title: '已提交，请查询退款结果', icon: 'none' })
          } catch (error) {
            // A failed response may follow a persisted submission; reread before retrying.
            await this.refresh()
            if (this.data.error) this.setData({ authorized: false })
            wx.showToast({ title: error.message, icon: 'none' })
          } finally {
            this.setData({ refundBusy: false })
          }
        },
        fail: modalFailed,
      })
    } catch {
      modalFailed()
    }
  },
  async queryRefund(e) {
    if (this.data.refundBusy) return
    this.setData({ refundBusy: true })
    try {
      await getApp().store.queryRefund(e.currentTarget.dataset.id)
      await this.refresh()
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' })
    } finally {
      this.setData({ refundBusy: false })
    }
  },
  async toggle(e) {
    if (this.data.toggling) return
    this.setData({ toggling: true })
    try {
      const p = (await getApp().store.list()).find(
        (p) => p.id === e.currentTarget.dataset.id
      )
      await getApp().store.setAvailability(p.id, p.status === 'offline')
      await this.refresh()
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' })
    } finally {
      this.setData({ toggling: false })
    }
  },
})
