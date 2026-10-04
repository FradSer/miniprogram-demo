const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const compilerDir =
  process.env.WECHAT_COMPILER_DIR ||
  '/Applications/wechatwebdevtools.app/Contents/Resources/app.asar.unpacked/node_modules/wcc-exec'
const config = JSON.parse(fs.readFileSync(path.join(root, 'app.json')))
const components = Object.values(config.usingComponents).map(component =>
  component.slice(1)
)
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'scp-template-check-'))
try {
  for (const [compiler, files] of [
    ['wcc', [...config.pages, ...components].map(file => file + '.wxml')],
    [
      'wcsc',
      [
        'app.wxss',
        ...config.pages.map(file => file + '.wxss').filter(file => fs.existsSync(path.join(root, file))),
        'miniprogram_npm/weui-miniprogram/index.wxss',
        ...components.map(file => file + '.wxss'),
      ],
    ],
  ]) {
    const executable = path.join(compilerDir, compiler)
    if (!fs.existsSync(executable))
      throw new Error('微信编译器不存在，请设置 WECHAT_COMPILER_DIR')
    const result = spawnSync(
      executable,
      ['-o', path.join(output, compiler + '.js'), ...files],
      { cwd: root, encoding: 'utf8' }
    )
    if (result.error) throw result.error
    if (result.status !== 0)
      throw new Error(result.stderr || result.stdout || `${compiler} failed`)
    console.log(`${compiler}: ${files.length} templates/styles compiled`)
  }
} finally {
  fs.rmSync(output, { recursive: true, force: true })
}
