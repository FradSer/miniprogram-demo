const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createAuth } = require('../../server/auth.cjs')
test('Given 微信登录结果 When 建立会话 Then 角色来自服务端配置且过期后失效', async t => {
  let now = 1000
  const auth = createAuth({
    filename: ':memory:',
    exchangeCode: async () => ({ openid: 'user-a' }),
    adminIds: ['user-a'],
    now: () => now,
    ttl: 100,
  })
  t.after(() => auth.close())
  const result = await auth.login('one-time-code')
  assert.equal(result.role, 'admin')
  assert.equal(auth.authenticate(result.token).id, 'user-a')
  now = 1100
  assert.equal(auth.authenticate(result.token), null)
})
test('Given 微信接口错误或无用户标识 When 登录 Then 不建立会话且不暴露上游数据', async t => {
  const auth = createAuth({
    filename: ':memory:',
    exchangeCode: async () => ({
      errcode: 40029,
      errmsg: 'upstream private detail',
    }),
  })
  t.after(() => auth.close())
  await assert.rejects(auth.login('invalid'), /微信登录失败/)
  assert.equal(auth.authenticate('unknown'), null)
})
test('Given 同一个微信 code When 重放 Then 拒绝建立第二个会话', async t => {
  const auth = createAuth({
    filename: ':memory:',
    exchangeCode: async () => ({ openid: 'buyer' }),
  })
  t.after(() => auth.close())
  await auth.login('single-code')
  await assert.rejects(auth.login('single-code'), /已使用/)
})
test('Given 微信临时网络故障 When 同一 code 重试 Then 可重新交换', async t => {
  let attempts = 0
  const auth = createAuth({
    filename: ':memory:',
    exchangeCode: async () => {
      if (++attempts === 1) throw new Error('temporary')
      return { openid: 'buyer' }
    },
  })
  t.after(() => auth.close())
  await assert.rejects(auth.login('retry-code'), /失败/)
  assert.ok((await auth.login('retry-code')).token)
})
test('Given 微信临时业务错误 When 同一 code 重试 Then 不被失败claim锁定', async t => {
  let attempts = 0
  const auth = createAuth({
    filename: ':memory:',
    exchangeCode: async () =>
      ++attempts === 1 ? { errcode: -1 } : { openid: 'buyer' },
  })
  t.after(() => auth.close())
  await assert.rejects(auth.login('retry-upstream-code'), /失败/)
  assert.ok((await auth.login('retry-upstream-code')).token)
})
