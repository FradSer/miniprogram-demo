function createRemoteStore(platform, baseUrl) {
  if (!/^https:\/\/[^\s]+$/.test(baseUrl))
    throw new Error('请配置 HTTPS 服务地址')
  const base = baseUrl.replace(/\/$/, '')
  let session = null
  let pendingLogin = null
  const consignmentAttempts = new Map()
  let consignmentSequence = 0
  const attemptStorageKey = 'scp-consignment-attempts-v1:' + base
  const canPersistAttempts =
    typeof platform.getStorageSync === 'function' &&
    typeof platform.setStorageSync === 'function'
  let attemptsLoaded = false
  function loadAttempts() {
    if (attemptsLoaded) return
    if (canPersistAttempts) {
      let saved
      try {
        saved = platform.getStorageSync(attemptStorageKey)
      } catch {
        throw new Error('无法读取寄卖重试记录，请稍后再试')
      }
      if (saved !== undefined && saved !== null && saved !== '') {
        if (
          saved.version !== 1 ||
          !Array.isArray(saved.attempts) ||
          saved.attempts.some(
            (entry) =>
              !entry ||
              typeof entry.fingerprint !== 'string' ||
              typeof entry.requestId !== 'string' ||
              !/^[A-Za-z0-9_-]{16,128}$/.test(entry.requestId)
          ) ||
          new Set(saved.attempts.map((entry) => entry.fingerprint)).size !==
            saved.attempts.length
        )
          throw new Error('寄卖重试记录无效，请先核对历史申请')
        for (const entry of saved.attempts)
          consignmentAttempts.set(entry.fingerprint, {
            requestId: entry.requestId,
            pending: null,
          })
      }
    }
    attemptsLoaded = true
  }
  function saveAttempts(exclude) {
    if (!canPersistAttempts) return
    const attempts = Array.from(
      consignmentAttempts,
      ([fingerprint, attempt]) => ({
        fingerprint,
        requestId: attempt.requestId,
      })
    ).filter((entry) => entry.fingerprint !== exclude)
    try {
      platform.setStorageSync(attemptStorageKey, { version: 1, attempts })
    } catch {
      throw new Error('无法保存寄卖重试记录，请稍后再试')
    }
  }

  function request(path, data, token) {
    return new Promise((resolve, reject) => {
      platform.request({
        url: base + path,
        method: 'POST',
        timeout: 15000,
        data,
        header: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        success(response) {
          if (response.statusCode >= 200 && response.statusCode < 300)
            resolve(response.data)
          else {
            const error = new Error(
              (response.data && response.data.error) || '服务请求失败'
            )
            error.status = response.statusCode
            reject(error)
          }
        },
        fail() {
          reject(new Error('网络连接失败，请重试'))
        },
      })
    })
  }
  function login() {
    if (session && (!session.expires || session.expires > Date.now()))
      return Promise.resolve(session)
    if (pendingLogin) return pendingLogin
    pendingLogin = new Promise((resolve, reject) =>
      platform.login({
        success: (result) =>
          result.code
            ? resolve(result.code)
            : reject(new Error('微信登录失败')),
        fail: () => reject(new Error('微信登录失败')),
      })
    )
      .then((code) => request('/login', { code }))
      .then((result) => {
        if (!result || typeof result.token !== 'string')
          throw new Error('登录响应无效')
        session = result
        return result
      })
      .finally(() => {
        pendingLogin = null
      })
    return pendingLogin
  }
  async function call(
    action,
    input = {},
    requiresLogin = true,
    retried = false
  ) {
    const identity = requiresLogin ? await login() : session
    try {
      const data = await request(
        '/api',
        { action, input },
        identity && identity.token
      )
      return data.result
    } catch (error) {
      if (error.status === 401) {
        if (session === identity) session = null
        if (!retried && requiresLogin) return call(action, input, true, true)
      }
      throw error
    }
  }
  return {
    login,
    requestRefund: (id, reason) => call('requestRefund', { id, reason }),
    async processRefund(orderId) {
      const identity = await login()
      return (await request('/refund/process', { orderId }, identity.token))
        .result
    },
    async queryRefund(orderId) {
      const identity = await login()
      return (await request('/refund/query', { orderId }, identity.token))
        .result
    },
    async queryPayment(orderId) {
      const identity = await login()
      return (await request('/payment/query', { orderId }, identity.token))
        .result
    },
    async closePayment(orderId) {
      const identity = await login()
      const result = await request(
        '/payment/close',
        { orderId },
        identity.token
      )
      return result.result
    },
    async prepayOrder(orderId) {
      const identity = await login()
      const result = await request(
        '/payment/prepay',
        { orderId },
        identity.token
      )
      return result.result
    },
    async uploadImage(base64) {
      const identity = await login()
      const result = await request('/upload', { base64 }, identity.token)
      return result.url
    },
    list: (filters) => call('list', filters || {}, false),
    orders: () => call('orders'),
    consignments: () => call('consignments'),
    placeOrder: (productId, receiver) =>
      call('placeOrder', { productId, receiver }),
    cancelOrder: (id) => call('cancelOrder', { id }),
    completeOrder: (id) => call('completeOrder', { id }),
    saveProduct: (input) => call('saveProduct', input),
    setAvailability: (id, available) =>
      call('setAvailability', { id, available }),
    shipOrder: (id, tracking) => call('shipOrder', { id, tracking }),
    async submitConsignment(input) {
      loadAttempts()
      const fields = Object.fromEntries(
        ['brand', 'title', 'condition', 'phone'].map((field) => [
          field,
          field !== 'phone' && typeof input[field] === 'string'
            ? input[field].trim()
            : input[field],
        ])
      )
      const fingerprint = JSON.stringify(fields)
      let attempt = consignmentAttempts.get(fingerprint)
      if (!attempt) {
        // Correlation only, never an authentication secret. Retain unknown attempts
        // in the app store so navigation or a 401 retry cannot change their identity.
        const randomPart = () =>
          Math.random().toString(36).slice(2, 14).padEnd(12, '0')
        attempt = {
          requestId: `${Date.now().toString(36)}-${++consignmentSequence}-${randomPart()}-${randomPart()}`,
          pending: null,
        }
        consignmentAttempts.set(fingerprint, attempt)
      }
      if (!attempt.pending) {
        saveAttempts()
        attempt.pending = call('submitConsignment', {
          ...fields,
          requestId: attempt.requestId,
        })
          .then((result) => {
            if (
              !result ||
              typeof result.id !== 'string' ||
              !result.id ||
              result.requestId !== attempt.requestId ||
              !['pending', 'accepted', 'rejected'].includes(result.status) ||
              !Object.keys(fields).every(
                (field) =>
                  typeof result[field] === 'string' &&
                  result[field] === fields[field]
              )
            )
              throw new Error('申请结果尚未确认，请核对后重试')
            if (consignmentAttempts.get(fingerprint) === attempt) {
              saveAttempts(fingerprint)
              consignmentAttempts.delete(fingerprint)
            }
            return result
          })
          .finally(() => {
            attempt.pending = null
          })
      }
      return attempt.pending
    },
    reviewConsignment: (id, status, note) =>
      call('reviewConsignment', { id, status, note }),
  }
}
module.exports = { createRemoteStore }
