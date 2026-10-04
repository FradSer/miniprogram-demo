const fs = require('node:fs')
const path = require('node:path')
const source = path.join(
  path.dirname(require.resolve('weui-miniprogram/package.json')),
  'miniprogram_dist'
)
const target = path.resolve(__dirname, '../miniprogram_npm/weui-miniprogram')
fs.mkdirSync(target, { recursive: true })
fs.cpSync(source, target, { recursive: true })
console.log('WeUI distribution copied to miniprogram_npm/weui-miniprogram')
