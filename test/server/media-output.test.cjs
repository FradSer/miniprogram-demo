const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHttpServer } = require('../../server/http.cjs')
test('Given 四个未完成图片响应 When 第五个请求到达 Then 拒绝且结束后释放额度', async t => {
  let release
  const gate = new Promise(resolve => {
    release = resolve
  })
  let started = 0
  let ready
  const four = new Promise(resolve => {
    ready = resolve
  })
  const server = createHttpServer({
    service: {},
    authenticate: async () => null,
    media: {
      read: async () => {
        started++
        if (started === 4) ready()
        await gate
        return Buffer.from('image')
      },
    },
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    release()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  })
  const url = `http://127.0.0.1:${server.address().port}/media/test.jpg`
  const requests = Array.from({ length: 4 }, () => fetch(url))
  try {
    await four
    const fifth = await fetch(url, { signal: AbortSignal.timeout(1000) })
    assert.equal(fifth.status, 503)
  } finally {
    release()
  }
  for (const response of await Promise.all(requests)) {
    assert.equal(response.status, 200)
    await response.arrayBuffer()
  }
  const next = await fetch(url)
  assert.equal(next.status, 200)
  await next.arrayBuffer()
})
test(
  'Given 图片读取未完成 When 总响应时限到达 Then 断开并释放响应额度',
  { timeout: 2000 },
  async t => {
    let release
    const gate = new Promise(resolve => {
      release = resolve
    })
    let stalled = true
    const server = createHttpServer({
      service: {},
      authenticate: async () => null,
      imageResponseTimeoutMs: 30,
      media: {
        read: async () => {
          if (stalled) await gate
          return Buffer.from('image')
        },
      },
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(async () => {
      release()
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    })
    const url = `http://127.0.0.1:${server.address().port}/media/test.jpg`
    await assert.rejects(fetch(url), error => error.name === 'TypeError')
    stalled = false
    release()
    const response = await fetch(url)
    assert.equal(response.status, 200)
    await response.arrayBuffer()
  }
)
