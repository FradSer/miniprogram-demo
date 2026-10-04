const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createService } = require('../../server/service.cjs')
const buyer = { id: 'buyer', role: 'customer' }
const input = {
  brand: '品牌',
  title: '手袋',
  condition: '轻微使用',
  phone: '13800138000',
  requestId: 'request-1234567890',
}

test('Given 寄卖请求已保存 When 同用户同编号重试或重启后重试 Then 返回同一申请且冲突拒绝', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-consignment-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const filename = path.join(directory, 'resale.db')
  let service = createService(filename, [])
  t.after(() => service.close())
  const first = service.execute(buyer, 'submitConsignment', input)
  assert.equal(
    service.execute(buyer, 'submitConsignment', { ...input, brand: ' 品牌 ' })
      .id,
    first.id
  )
  assert.equal(service.execute(buyer, 'consignments').length, 1)
  assert.throws(
    () =>
      service.execute(buyer, 'submitConsignment', {
        ...input,
        title: '另一件商品',
      }),
    /编号.*内容/
  )
  service.execute({ id: 'admin', role: 'admin' }, 'reviewConsignment', {
    id: first.id,
    status: 'accepted',
    note: '核对后建议寄卖',
  })
  service.close()
  service = createService(filename, [])
  assert.equal(service.execute(buyer, 'submitConsignment', input).id, first.id)
  assert.equal(
    service.execute(buyer, 'submitConsignment', input).status,
    'accepted'
  )
  assert.equal(service.execute(buyer, 'consignments')[0].note, '核对后建议寄卖')
  const other = service.execute({ id: 'other' }, 'submitConsignment', input)
  assert.notEqual(other.id, first.id)
  assert.equal(service.execute(buyer, 'consignments').length, 1)
})

test('Given 非法寄卖请求编号 When 提交 Then 拒绝且不保存申请；旧客户端无编号仍可提交', (t) => {
  const service = createService(':memory:', [])
  t.after(() => service.close())
  for (const requestId of [
    null,
    1,
    '',
    'short',
    'x'.repeat(129),
    '../request-1234567890',
  ])
    assert.throws(
      () =>
        service.execute(buyer, 'submitConsignment', { ...input, requestId }),
      /请求编号/
    )
  assert.equal(service.execute(buyer, 'consignments').length, 0)
  const { requestId, ...legacy } = input
  assert.ok(service.execute(buyer, 'submitConsignment', legacy).id)
})
