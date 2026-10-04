const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const { createHttpServer } = require('../../server/http.cjs')
const { createService } = require('../../server/service.cjs')
test('Given HTTP 请求 When 伪造角色或提交未知操作 Then 服务端鉴权拒绝', async t => {
  const service = createService(':memory:', [])
  const token = randomBytes(32).toString('hex')
  const server = createHttpServer({
    service,
    authenticate: async value =>
      value === token ? { id: 'buyer', role: 'customer' } : null,
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    service.close()
  })
  const url = `http://127.0.0.1:${server.address().port}/api`
  const post = (body, auth) =>
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(auth ? { Authorization: 'Bearer ' + auth } : {}),
      },
      body: JSON.stringify(body),
    })
  assert.equal(
    (
      await post(
        {
          action: 'saveProduct',
          actor: { id: 'attacker', role: 'admin' },
          input: {},
        },
        token
      )
    ).status,
    403
  )
  assert.equal((await post({ action: 'orders' })).status, 401)
  assert.equal((await post({ action: '__proto__' }, token)).status, 400)
  assert.equal((await post({ action: 'list' })).status, 200)
})
test('Given 登录接口 When 用 code 换会话再请求 Then 可读取自己的订单', async t => {
  const { createAuth } = require('../../server/auth.cjs')
  const auth = createAuth({
    filename: ':memory:',
    exchangeCode: async () => ({ openid: 'buyer' }),
  })
  const service = createService(':memory:', [])
  const server = createHttpServer({
    service,
    authenticate: token => auth.authenticate(token),
    login: code => auth.login(code),
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    auth.close()
    service.close()
  })
  const base = `http://127.0.0.1:${server.address().port}`
  const response = await fetch(base + '/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'single-login-code', role: 'admin' }),
  })
  assert.equal(response.status, 200)
  const session = await response.json()
  assert.equal(session.role, 'customer')
  const orders = await fetch(base + '/api', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + session.token,
    },
    body: JSON.stringify({ action: 'orders' }),
  })
  assert.equal(orders.status, 200)
})
test('Given 错误搜索字段 When HTTP调用 Then 返回校验错误并隐藏内部异常', async t => {
  const service = createService(':memory:', [])
  const server = createHttpServer({ service, authenticate: async () => null })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    service.close()
  })
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'list', input: { query: 1 } }),
    }
  )
  const body = await response.json()
  assert.equal(response.status, 400)
  assert.equal(body.error, '搜索参数无效')
})
