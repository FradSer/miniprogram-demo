const { BusinessError } = require('./errors')
// Local demonstration storage. Production inventory must be reserved on a server.
function createStore(storage, seed) {
  const hasText = value => typeof value === 'string' && value.trim().length > 0
  function read() {
    return (
      storage.read() || {
        products: seed.map(product => ({ ...product })),
        orders: [],
        sequence: 0,
      }
    )
  }
  return {
    list(filters = {}) {
      if (
        !filters ||
        (filters.query !== undefined && typeof filters.query !== 'string') ||
        (filters.category !== undefined && typeof filters.category !== 'string')
      )
        throw new BusinessError('搜索参数无效')
      const query = (filters.query || '').trim().toLowerCase()
      return read().products.filter(
        product =>
          (!query ||
            `${product.title} ${product.brand}`
              .toLowerCase()
              .includes(query)) &&
          (!filters.category || product.category === filters.category)
      )
    },
    orders() {
      return read().orders
    },
    consignments() {
      return read().consignments || []
    },
    submitConsignment(input) {
      if (
        !hasText(input.brand) ||
        !hasText(input.title) ||
        !hasText(input.condition) ||
        !/^1\d{10}$/.test(input.phone || '')
      )
        throw new BusinessError('请填写品牌、商品、成色和有效手机号')
      const state = read()
      state.sequence += 1
      const entry = {
        id: `SELL-${state.sequence}`,
        brand: input.brand.trim(),
        title: input.title.trim(),
        condition: input.condition.trim(),
        phone: input.phone,
        status: 'pending',
      }
      state.consignments = [entry, ...(state.consignments || [])]
      storage.write(state)
      return entry
    },
    saveProduct(input) {
      if (
        !hasText(input.title) ||
        !hasText(input.brand) ||
        !['包袋', '腕表', '珠宝', '鞋履'].includes(input.category) ||
        !Number.isSafeInteger(input.price) ||
        input.price <= 0
      )
        throw new BusinessError('请填写商品名称、品牌、分类和有效价格')
      const state = read()
      const existing = input.id && state.products.find(p => p.id === input.id)
      if (input.id && !existing) throw new BusinessError('商品不存在')
      if (existing && ['reserved', 'sold'].includes(existing.status))
        throw new BusinessError('锁定或售出商品不可编辑')
      const images =
        input.images === undefined
          ? (existing && existing.images) || [
              (existing && existing.image) || '/assets/product-1.png',
            ]
          : input.images
      if (
        !Array.isArray(images) ||
        !images.length ||
        images.length > 9 ||
        images.some(
          image =>
            typeof image !== 'string' ||
            image.length > 2048 ||
            (!/^https:\/\/[^\s/?#]+(?:[/?#][^\s]*)?$/.test(image) &&
              !/^\/assets\/product-[1-6]\.png$/.test(image))
        )
      )
        throw new BusinessError('图片需为有效 HTTPS 地址，最多9张')
      state.sequence += 1
      const product = {
        id: existing ? existing.id : `NEW-${state.sequence}`,
        title: input.title.trim(),
        brand: input.brand.trim(),
        category: input.category,
        price: input.price,
        condition: input.condition || '待核验',
        defects: input.defects || '待核验',
        accessories: input.accessories || '待核验',
        authentication: '演示商品，未经过真实鉴定',
        images: [...images],
        image: images[0],
        status: existing ? existing.status : 'offline',
      }
      if (existing) state.products[state.products.indexOf(existing)] = product
      else state.products.unshift(product)
      storage.write(state)
      return product
    },
    setAvailability(id, available) {
      const state = read()
      const product = state.products.find(p => p.id === id)
      if (!product || !['available', 'offline'].includes(product.status))
        throw new BusinessError('锁定或售出商品不可上下架')
      product.status = available ? 'available' : 'offline'
      storage.write(state)
    },
    placeOrder(productId, receiver) {
      if (
        !receiver ||
        !hasText(receiver.name) ||
        !/^1\d{10}$/.test(receiver.phone || '') ||
        !hasText(receiver.address)
      ) {
        throw new BusinessError('请填写完整收货信息和有效手机号')
      }
      const state = read()
      const product = state.products.find(item => item.id === productId)
      if (!product || product.status !== 'available')
        throw new BusinessError('商品当前不可购买')
      state.sequence += 1
      const order = {
        id: `DEMO-${state.sequence}`,
        productId,
        title: product.title,
        total: product.price,
        receiver: {
          name: receiver.name.trim(),
          phone: receiver.phone,
          address: receiver.address.trim(),
        },
        status: 'pending',
        createdAt: Date.now(),
      }
      product.status = 'reserved'
      state.orders.unshift(order)
      storage.write(state)
      return order
    },
    reviewConsignment(id, status, note) {
      if (!['accepted', 'rejected'].includes(status) || !hasText(note))
        throw new BusinessError('请填写评估结果与说明')
      const state = read()
      const entry = (state.consignments || []).find(item => item.id === id)
      if (!entry || entry.status !== 'pending')
        throw new BusinessError('申请不存在或已处理')
      entry.status = status
      entry.note = note.trim()
      storage.write(state)
    },
    shipOrder(id, tracking) {
      if (!hasText(tracking)) throw new BusinessError('请填写演示物流单号')
      const state = read()
      const order = state.orders.find(item => item.id === id)
      if (!order || !['pending', 'paid'].includes(order.status))
        throw new BusinessError('订单当前不可发货')
      const product = state.products.find(item => item.id === order.productId)
      order.status = 'shipped'
      order.tracking = tracking.trim()
      product.status = 'sold'
      storage.write(state)
    },
    completeOrder(id) {
      const state = read()
      const order = state.orders.find(item => item.id === id)
      if (!order || order.status !== 'shipped')
        throw new BusinessError('订单当前不可收货')
      order.status = 'completed'
      storage.write(state)
    },
    cancelOrder(orderId) {
      const state = read()
      const order = state.orders.find(item => item.id === orderId)
      if (!order || order.status !== 'pending')
        throw new BusinessError('订单当前不可取消')
      const product = state.products.find(item => item.id === order.productId)
      order.status = 'cancelled'
      product.status = 'available'
      storage.write(state)
    },
  }
}
module.exports = { createStore }
