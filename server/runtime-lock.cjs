const { DatabaseSync } = require('node:sqlite')
const fs = require('node:fs')

// Dedicated lock database: inventory/auth transactions remain independent.
// SQLite releases the transaction lock when the owning process exits.
function acquireRuntimeLock(filename) {
  const lockfile = filename + '.runtime-lock.db'
  const db = new DatabaseSync(lockfile, { timeout: 0 })
  try {
    fs.chmodSync(lockfile, 0o600)
    db.exec('BEGIN EXCLUSIVE')
  } catch {
    db.close()
    throw new Error('此数据库已有运行实例或无法获取运行锁')
  }
  let closed = false
  return () => {
    if (closed) return
    closed = true
    try {
      db.exec('ROLLBACK')
    } finally {
      db.close()
    }
  }
}
module.exports = { acquireRuntimeLock }
