const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createRemoteStore } = require('../../resale/services/remote')
test('Given 网络适配器 When 并发登录请求 Then 合并登录且使用服务器会话', async () => {
  let logins = 0,
    requests = []
  const platform = {
    login: (o) => {
      logins++
      setTimeout(() => o.success({ code: 'one-time' }), 1)
    },
    request: (o) => {
      requests.push(o)
      if (o.url.endsWith('/login'))
        o.success({
          statusCode: 200,
          data: { token: 'runtime-session', role: 'customer' },
        })
      else o.success({ statusCode: 200, data: { result: [] } })
    },
  }
  const store = createRemoteStore(platform, 'https://example.test')
  await Promise.all([store.orders(), store.consignments()])
  assert.equal(logins, 1)
  assert.equal(requests.filter((r) => r.url.endsWith('/api')).length, 2)
  assert.equal(requests.at(-1).header.Authorization, 'Bearer runtime-session')
})
test('Given 网络请求失败 When 调用商城 Then 拒绝Promise供页面显示错误', async () => {
  const store = createRemoteStore(
    { request: (o) => o.fail({ errMsg: 'network unavailable' }) },
    'https://example.test'
  )
  await assert.rejects(store.list(), /网络/)
})
test('Given 过期会话 When 查询订单 Then 重新登录并自动重试一次', async () => {
  let logins = 0,
    calls = 0
  const platform = {
    login: (o) => {
      logins++
      o.success({ code: 'code-' + logins })
    },
    request: (o) => {
      if (o.url.endsWith('/login'))
        o.success({
          statusCode: 200,
          data: {
            token: 'session-' + logins,
            expires: Date.now() + 100000,
            role: 'customer',
          },
        })
      else
        o.success(
          ++calls === 1
            ? { statusCode: 401, data: { error: '请先登录' } }
            : { statusCode: 200, data: { result: [] } }
        )
    },
  }
  const store = createRemoteStore(platform, 'https://example.test')
  assert.deepEqual(await store.orders(), [])
  assert.equal(logins, 2)
  assert.equal(calls, 2)
})

test('Given 寄卖响应丢失 When 同内容重试 Then 复用请求编号，成功后的新提交使用新编号', async () => {
  const sent = []
  let fail = true
  const store = createRemoteStore(
    {
      login: (options) => options.success({ code: 'local-test' }),
      request: (options) => {
        if (options.url.endsWith('/login'))
          return options.success({
            statusCode: 200,
            data: { token: 'session' },
          })
        sent.push(options.data.input)
        if (fail) {
          fail = false
          return options.fail()
        }
        options.success({
          statusCode: 200,
          data: {
            result: {
              id: 'application',
              status: 'pending',
              ...options.data.input,
            },
          },
        })
      },
    },
    'https://example.test'
  )
  const input = {
    brand: '品牌',
    title: '手袋',
    condition: '轻微使用',
    phone: '13800138000',
  }
  await assert.rejects(store.submitConsignment(input), /网络/)
  await store.submitConsignment({ ...input, brand: ' 品牌 ' })
  assert.match(sent[0].requestId, /^[A-Za-z0-9_-]{16,128}$/)
  assert.equal(sent[1].requestId, sent[0].requestId)
  await store.submitConsignment(input)
  assert.notEqual(sent[2].requestId, sent[0].requestId)
})

test('Given 同内容寄卖请求仍在等待 When 第二调用到达 Then 共用同一次请求和结果', async () => {
  const pending = []
  const store = createRemoteStore(
    {
      login: (options) => options.success({ code: 'local-test' }),
      request: (options) => {
        if (options.url.endsWith('/login'))
          options.success({ statusCode: 200, data: { token: 'session' } })
        else pending.push(options)
      },
    },
    'https://example.test'
  )
  const input = {
    brand: '品牌',
    title: '手袋',
    condition: '轻微使用',
    phone: '13800138000',
  }
  const first = store.submitConsignment(input),
    second = store.submitConsignment(input)
  await new Promise(setImmediate)
  assert.equal(pending.length, 1)
  pending[0].success({
    statusCode: 200,
    data: {
      result: { id: 'saved', status: 'pending', ...pending[0].data.input },
    },
  })
  const results = await Promise.all([first, second])
  assert.deepEqual(
    results.map((result) => result.id),
    ['saved', 'saved']
  )
})

test('Given 寄卖响应丢失后store重建 When 重试 Then 从本机恢复原编号，成功后清除', async () => {
  const storage = new Map(),
    sent = []
  let failed = true
  const platform = {
    getStorageSync: (key) => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
    login: (options) => options.success({ code: 'local-test' }),
    request: (options) => {
      if (options.url.endsWith('/login'))
        return options.success({ statusCode: 200, data: { token: 'session' } })
      sent.push(options.data.input)
      if (failed) {
        failed = false
        return options.fail()
      }
      options.success({
        statusCode: 200,
        data: {
          result: { id: 'saved', status: 'pending', ...options.data.input },
        },
      })
    },
  }
  const input = {
    brand: '品牌',
    title: '手袋',
    condition: '轻微使用',
    phone: '13800138000',
  }
  await assert.rejects(
    createRemoteStore(platform, 'https://example.test').submitConsignment(
      input
    ),
    /网络/
  )
  await createRemoteStore(platform, 'https://example.test').submitConsignment(
    input
  )
  assert.equal(sent[1].requestId, sent[0].requestId)
  await createRemoteStore(platform, 'https://example.test').submitConsignment(
    input
  )
  assert.notEqual(sent[2].requestId, sent[0].requestId)
})

test('Given 本机无法保存寄卖重试记录 When 提交 Then 不发起网络提交', async () => {
  let calls = 0
  const store = createRemoteStore(
    {
      getStorageSync: () => undefined,
      setStorageSync: () => {
        throw new Error('storage unavailable')
      },
      login: (options) => options.success({ code: 'local-test' }),
      request: (options) => {
        calls++
        options.success({ statusCode: 200, data: { result: {} } })
      },
    },
    'https://example.test'
  )
  await assert.rejects(
    store.submitConsignment({
      brand: '品牌',
      title: '手袋',
      condition: '轻微使用',
      phone: '13800138000',
    }),
    /保存.*重试记录/
  )
  assert.equal(calls, 0)
})

test('Given 服务器确认后清理本机记录失败 When 重试 Then 仍沿用原编号', async () => {
  const storage = new Map(),
    sent = []
  let writes = 0
  const platform = {
    getStorageSync: (key) => storage.get(key),
    setStorageSync: (key, value) => {
      if (++writes === 2) throw new Error('storage unavailable')
      storage.set(key, structuredClone(value))
    },
    login: (options) => options.success({ code: 'local-test' }),
    request: (options) => {
      if (options.url.endsWith('/login'))
        return options.success({ statusCode: 200, data: { token: 'session' } })
      sent.push(options.data.input.requestId)
      options.success({
        statusCode: 200,
        data: {
          result: { id: 'saved', status: 'pending', ...options.data.input },
        },
      })
    },
  }
  const store = createRemoteStore(platform, 'https://example.test')
  const input = {
    brand: '品牌',
    title: '手袋',
    condition: '轻微使用',
    phone: '13800138000',
  }
  await assert.rejects(store.submitConsignment(input), /保存.*重试记录/)
  await store.submitConsignment(input)
  assert.equal(sent[1], sent[0])
})

test('Given 本机重试记录损坏 When 提交寄卖 Then 不猜测新编号且其他读取仍可用', async () => {
  let calls = 0
  const store = createRemoteStore(
    {
      getStorageSync: () => ({ version: 9, attempts: [] }),
      setStorageSync() {},
      request: (options) => {
        calls++
        options.success({ statusCode: 200, data: { result: [] } })
      },
    },
    'https://example.test'
  )
  await assert.rejects(store.submitConsignment({}), /重试记录无效/)
  assert.equal(calls, 0)
  assert.deepEqual(await store.list(), [])
})

test('Given 服务器返回畸形成功结果 When 再次提交 Then 拒绝未知结果并保留同一编号', async () => {
  const sent = []
  let malformed = true
  const store = createRemoteStore(
    {
      login: (options) => options.success({ code: 'local-test' }),
      request: (options) => {
        if (options.url.endsWith('/login'))
          return options.success({
            statusCode: 200,
            data: { token: 'session' },
          })
        sent.push(options.data.input.requestId)
        options.success({
          statusCode: 200,
          data: malformed
            ? {}
            : {
                result: {
                  id: 'saved',
                  status: 'pending',
                  ...options.data.input,
                },
              },
        })
      },
    },
    'https://example.test'
  )
  const input = {
    brand: '品牌',
    title: '手袋',
    condition: '轻微使用',
    phone: '13800138000',
  }
  await assert.rejects(store.submitConsignment(input), /申请结果.*确认/)
  malformed = false
  await store.submitConsignment(input)
  assert.equal(sent[1], sent[0])
})
