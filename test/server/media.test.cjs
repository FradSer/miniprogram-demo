const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const { createMedia } = require('../../server/media.cjs')
test('Given 商品图片 When 保存与读取 Then 服务端重编码并限制格式与路径', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-media-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const media = createMedia({
    directory: dir,
    publicBaseUrl: 'https://example.test',
  })
  const data = fs.readFileSync(
    path.resolve(__dirname, '../../resale/assets/product-1.png')
  )
  const url = await media.save(data.toString('base64'))
  assert.match(url, /^https:\/\/example.test\/media\/[a-f0-9]{64}\.jpg$/)
  assert.equal((await media.read(url.split('/').at(-1)))[0], 255)
  await assert.rejects(
    media.save(Buffer.from('<svg/>').toString('base64')),
    /格式/
  )
  await assert.rejects(media.save('a'.repeat(3000000)), /大小/)
  assert.equal(await media.read('../auth.cjs'), null)
})
test('Given 上传接口 When 普通用户上传 Then 拒绝，管理员上传后可读取图片', async t => {
  const { createHttpServer } = require('../../server/http.cjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-media-http-'))
  const media = createMedia({
    directory: dir,
    publicBaseUrl: 'https://example.test',
  })
  const tokens = {
    admin: require('node:crypto').randomBytes(32).toString('hex'),
    buyer: require('node:crypto').randomBytes(32).toString('hex'),
  }
  const server = createHttpServer({
    service: {},
    media,
    authenticate: async token =>
      token === tokens.admin
        ? { id: 'admin', role: 'admin' }
        : token === tokens.buyer
          ? { id: 'buyer', role: 'customer' }
          : null,
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const base = `http://127.0.0.1:${server.address().port}`
  const base64 = fs
    .readFileSync(path.resolve(__dirname, '../../resale/assets/product-1.png'))
    .toString('base64')
  const upload = token =>
    fetch(base + '/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify({ base64 }),
    })
  assert.equal((await upload(tokens.buyer)).status, 403)
  const response = await upload(tokens.admin)
  assert.equal(response.status, 200)
  const data = await response.json()
  const image = await fetch(base + new URL(data.url).pathname)
  assert.equal(image.status, 200)
  assert.equal(image.headers.get('content-type'), 'image/jpeg')
})
test('Given 限额内的大型损坏图片 When 验证 Then 返回业务格式错误而不是正则栈溢出', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-media-large-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const media = createMedia({
    directory: dir,
    publicBaseUrl: 'https://example.test',
  })
  const bytes = Buffer.alloc(1800000)
  bytes[0] = 255
  bytes[1] = 216
  bytes[2] = 255
  await assert.rejects(
    media.save(bytes.toString('base64')),
    error => error.name === 'BusinessError'
  )
})
test('Given 预存目录和符号链接 When 读取图片 Then 不读取链接目标且目录收紧权限', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-media-symlink-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.chmodSync(dir, 0o755)
  const target = path.join(dir, 'private.txt')
  fs.writeFileSync(target, 'private')
  const name = 'a'.repeat(64) + '.jpg'
  fs.symlinkSync(target, path.join(dir, name))
  const media = createMedia({
    directory: dir,
    publicBaseUrl: 'https://example.test',
  })
  assert.equal(await media.read(name), null)
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
})
test('Given 超过并发上限的图片处理 When 同时上传 Then 部分请求拒绝并释放处理许可', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-media-concurrent-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const media = createMedia({
    directory: dir,
    publicBaseUrl: 'https://example.test',
  })
  const data = fs
    .readFileSync(path.resolve(__dirname, '../../resale/assets/product-1.png'))
    .toString('base64')
  const outcomes = await Promise.allSettled(
    Array.from({ length: 8 }, () => media.save(data))
  )
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 4)
  assert.ok(
    outcomes
      .filter(r => r.status === 'rejected')
      .every(r => r.reason.message.includes('繁忙'))
  )
  assert.ok(await media.save(data))
})
