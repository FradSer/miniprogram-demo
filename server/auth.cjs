const { DatabaseSync } = require('node:sqlite')
const { randomBytes, createHash } = require('node:crypto')
const digest = value => createHash('sha256').update(value).digest('hex')
function createAuth({
  filename,
  exchangeCode,
  adminIds = [],
  now = Date.now,
  ttl = 86400000,
}) {
  if (typeof exchangeCode !== 'function')
    throw new Error('必须提供微信身份交换器')
  const admins = new Set(adminIds)
  const db = new DatabaseSync(filename, { timeout: 5000 })
  db.exec(
    'CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS login_codes (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL)'
  )
  return {
    close() {
      db.close()
    },
    async login(code) {
      if (typeof code !== 'string' || !code.trim() || code.length > 256)
        throw new Error('登录凭证无效')
      const timestamp = now()
      db.prepare('DELETE FROM login_codes WHERE expires<=?').run(timestamp)
      db.prepare('DELETE FROM sessions WHERE expires<=?').run(timestamp)
      const claimed = db
        .prepare('INSERT OR IGNORE INTO login_codes(hash,expires) VALUES(?,?)')
        .run(digest(code), timestamp + 600000)
      if (!claimed.changes) throw new Error('登录凭证已使用，请重新登录')
      let data
      try {
        data = await exchangeCode(code)
      } catch {
        db.prepare('DELETE FROM login_codes WHERE hash=?').run(digest(code))
        throw new Error('微信登录失败，请重试')
      }
      if (
        !data ||
        data.errcode ||
        typeof data.openid !== 'string' ||
        !data.openid
      ) {
        db.prepare('DELETE FROM login_codes WHERE hash=?').run(digest(code))
        throw new Error('微信登录失败，请重试')
      }
      const token = randomBytes(32).toString('base64url')
      const expires = now() + ttl
      db.prepare('INSERT INTO sessions(hash,owner,expires) VALUES(?,?,?)').run(
        digest(token),
        data.openid,
        expires
      )
      return {
        token,
        expires,
        role: admins.has(data.openid) ? 'admin' : 'customer',
      }
    },
    authenticate(token) {
      if (typeof token !== 'string' || token.length > 256) return null
      const session = db
        .prepare('SELECT owner,expires FROM sessions WHERE hash=?')
        .get(digest(token))
      if (!session || session.expires <= now()) return null
      return {
        id: session.owner,
        role: admins.has(session.owner) ? 'admin' : 'customer',
      }
    },
    revoke(token) {
      if (typeof token === 'string')
        db.prepare('DELETE FROM sessions WHERE hash=?').run(digest(token))
    },
  }
}
function createWechatExchange({ appid, secret, request = fetch }) {
  if (!appid || !secret) throw new Error('服务端缺少微信登录配置')
  return async code => {
    const url = new URL('https://api.weixin.qq.com/sns/jscode2session')
    url.search = new URLSearchParams({
      appid,
      secret,
      js_code: code,
      grant_type: 'authorization_code',
    }).toString()
    const response = await request(url, { signal: AbortSignal.timeout(10000) })
    if (!response.ok) throw new Error('微信登录失败')
    return response.json()
  }
}
module.exports = { createAuth, createWechatExchange }
