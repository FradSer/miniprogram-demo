const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createService } = require('../../server/service.cjs')
const seed = [
  {
    id: 'bag',
    title: '手袋',
    brand: '品牌',
    category: '包袋',
    price: 10000,
    status: 'available',
  },
]
const buyer = { id: 'buyer', role: 'customer' }
const other = { id: 'other', role: 'customer' }
const admin = { id: 'admin', role: 'admin' }
const receiver = { name: '测试', phone: '13800138000', address: '测试地址' }
test('Given 两名用户 When 读取或取消他人订单 Then 拒绝访问', t => {
  const service = createService(':memory:', seed)
  t.after(() => service.close())
  const order = service.execute(buyer, 'placeOrder', {
    productId: 'bag',
    receiver,
  })
  assert.equal(service.execute(other, 'orders').length, 0)
  assert.throws(
    () => service.execute(other, 'cancelOrder', { id: order.id }),
    /无权/
  )
  assert.equal(service.execute(buyer, 'orders').length, 1)
})
test('Given 普通用户或未登录 When 修改库存 Then 拒绝且库存不变', t => {
  const service = createService(':memory:', seed)
  t.after(() => service.close())
  assert.throws(
    () =>
      service.execute(buyer, 'setAvailability', {
        id: 'bag',
        available: false,
      }),
    /管理/
  )
  assert.throws(
    () => service.execute(null, 'placeOrder', { productId: 'bag', receiver }),
    /登录/
  )
  assert.equal(service.execute(null, 'list').length, 1)
  service.execute(admin, 'setAvailability', { id: 'bag', available: false })
  assert.equal(service.execute(null, 'list').length, 0)
})
test('Given 同一数据库多个实例 When 两人争抢同件库存 Then 仅成功一单且失败事务回滚', t => {
  const fs = require('node:fs'),
    os = require('node:os'),
    path = require('node:path')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-db-test-'))
  const file = path.join(dir, 'inventory.db')
  const a = createService(file, seed),
    b = createService(file, seed)
  t.after(() => {
    a.close()
    b.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  a.execute(buyer, 'placeOrder', { productId: 'bag', receiver })
  assert.throws(
    () => b.execute(other, 'placeOrder', { productId: 'bag', receiver }),
    /不可购买/
  )
  assert.equal(b.execute(admin, 'orders').length, 1)
  a.execute(buyer, 'cancelOrder', { id: a.execute(buyer, 'orders')[0].id })
  assert.ok(b.execute(other, 'placeOrder', { productId: 'bag', receiver }))
})
test(
  'Given 两个独立线程同时下单 When 争抢同件商品 Then 仅一单成功',
  { timeout: 5000 },
  async t => {
    const fs = require('node:fs'),
      os = require('node:os'),
      path = require('node:path')
    const { Worker } = require('node:worker_threads')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-race-test-'))
    const file = path.join(dir, 'resale.db')
    const service = createService(file, seed)
    const workers = []
    t.after(async () => {
      await Promise.all(workers.map(w => w.terminate()))
      service.close()
      fs.rmSync(dir, { recursive: true, force: true })
    })
    const barrier = new SharedArrayBuffer(4)
    const run = id =>
      new Promise((resolve, reject) => {
        const worker = new Worker(
          `const {parentPort,workerData}=require('node:worker_threads');const {createService}=require(workerData.module);const s=createService(workerData.file,[]);parentPort.postMessage('ready');Atomics.wait(new Int32Array(workerData.barrier),0,0);try{s.execute({id:workerData.id,role:'customer'},'placeOrder',{productId:'bag',receiver:workerData.receiver});parentPort.postMessage('success')}catch(e){parentPort.postMessage(e.message)}finally{s.close()}`,
          {
            eval: true,
            workerData: {
              module: require.resolve('../../server/service.cjs'),
              file,
              id,
              receiver,
              barrier,
            },
          }
        )
        workers.push(worker)
        worker.on('error', reject)
        worker.on('message', value => {
          if (value === 'ready') {
            ready++
            if (ready === 2) {
              Atomics.store(new Int32Array(barrier), 0, 1)
              Atomics.notify(new Int32Array(barrier), 0)
            }
          } else resolve(value)
        })
      })
    let ready = 0
    const outcomes = await Promise.all([run('one'), run('two')])
    assert.equal(outcomes.filter(value => value === 'success').length, 1)
    assert.ok(outcomes.some(value => value.includes('不可购买')))
    assert.equal(service.execute(admin, 'orders').length, 1)
  }
)
