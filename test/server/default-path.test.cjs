const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '../..')
function directoryAtStartup(cwd, database) {
  const result = spawnSync(
    process.execPath,
    [
      '-e',
      `
    const fs = require('node:fs')
    fs.mkdirSync = directory => { process.stdout.write(directory); throw new Error('stop-before-write') }
    const { start } = require(${JSON.stringify(path.join(root, 'server/start.cjs'))})
    try { start({ WECHAT_APPID: 'local-test-app', WECHAT_APP_SECRET: require('node:crypto').randomBytes(32).toString('hex'), SCP_DATABASE: ${JSON.stringify(database)} }) }
    catch (error) { if (error.message !== 'stop-before-write') throw error }
  `,
    ],
    { cwd, encoding: 'utf8' }
  )
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}

test('Given 从仓库或服务目录启动 When 未指定数据库 Then 使用同一受忽略的数据目录', () => {
  const expected = path.join(root, 'server/data')
  assert.equal(directoryAtStartup(root), expected)
  assert.equal(directoryAtStartup(path.join(root, 'server')), expected)
})

test('Given 显式相对数据库路径 When 从服务目录启动 Then 保留相对工作目录解析', () => {
  assert.equal(
    directoryAtStartup(path.join(root, 'server'), 'custom/resale.db'),
    path.join(root, 'server/custom')
  )
})
