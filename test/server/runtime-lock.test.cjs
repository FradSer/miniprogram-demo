const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { acquireRuntimeLock } = require('../../server/runtime-lock.cjs')
test('Given 已运行数据库实例 When 第二实例启动 Then 拒绝且释放后允许重启', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-runtime-lock-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const filename = path.join(dir, 'resale.db')
  const release = acquireRuntimeLock(filename)
  try {
    assert.throws(() => acquireRuntimeLock(filename), /实例/)
  } finally {
    release()
  }
  const second = acquireRuntimeLock(filename)
  second()
  second()
})
test('Given 服务启动入口 When 同库重复启动 Then 获取运行锁并在关闭后释放', async t => {
  const { start } = require('../../server/start.cjs')
  const { once } = require('node:events')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-start-lock-'))
  const servers = []
  t.after(async () => {
    for (const server of servers)
      await new Promise(resolve => server.close(resolve))
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const env = {
    WECHAT_APPID: 'local-test-app',
    WECHAT_APP_SECRET: require('node:crypto').randomBytes(32).toString('hex'),
    SCP_DATABASE: path.join(dir, 'resale.db'),
    PORT: '0',
  }
  const first = start(env)
  servers.push(first)
  await once(first, 'listening')
  assert.throws(() => {
    const second = start(env)
    servers.push(second)
  }, /实例/)
  await new Promise(resolve => first.close(resolve))
  servers.shift()
  const restarted = start(env)
  servers.push(restarted)
  await once(restarted, 'listening')
})
test('Given 子进程持有运行锁 When 异常终止 Then 无需删除锁文件即可重启', async t => {
  const { spawn } = require('node:child_process')
  const { once } = require('node:events')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-crash-lock-'))
  const filename = path.join(dir, 'resale.db')
  const child = spawn(
    process.execPath,
    [
      '-e',
      `const { acquireRuntimeLock } = require(process.argv[1]); acquireRuntimeLock(process.argv[2]); process.send('locked'); setInterval(() => {}, 1000)`,
      path.resolve(__dirname, '../../server/runtime-lock.cjs'),
      filename,
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }
  )
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill('SIGKILL')
    fs.rmSync(dir, { recursive: true, force: true })
  })
  await once(child, 'message')
  assert.throws(() => acquireRuntimeLock(filename), /实例/)
  const stopped = once(child, 'exit')
  child.kill('SIGKILL')
  await stopped
  acquireRuntimeLock(filename)()
})
test('Given 端口已被占用 When CLI启动 Then 非零退出且不遗留运行锁', async t => {
  const { spawn } = require('node:child_process')
  const { once } = require('node:events')
  const occupied = require('node:net').createServer()
  await new Promise(resolve => occupied.listen(0, '127.0.0.1', resolve))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-bind-failure-'))
  const filename = path.join(dir, 'resale.db')
  t.after(async () => {
    await new Promise(resolve => occupied.close(resolve))
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const child = spawn(
    process.execPath,
    [path.resolve(__dirname, '../../server/start.cjs')],
    {
      env: {
        ...process.env,
        WECHAT_APPID: 'local-test-app',
        WECHAT_APP_SECRET: require('node:crypto')
          .randomBytes(32)
          .toString('hex'),
        SCP_DATABASE: filename,
        SCP_BIND: '127.0.0.1',
        PORT: String(occupied.address().port),
      },
      stdio: 'ignore',
    }
  )
  const [code] = await once(child, 'exit')
  assert.equal(code, 1)
  acquireRuntimeLock(filename)()
})
