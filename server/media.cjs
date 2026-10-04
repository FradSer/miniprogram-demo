const fs = require('node:fs/promises')
const { constants } = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const sharp = require('sharp')
const { BusinessError } = require('../resale/services/errors')
function createMedia({ directory, publicBaseUrl }) {
  const origin = new URL(publicBaseUrl)
  if (
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    origin.pathname !== '/'
  )
    throw new Error('图片服务需配置 HTTPS 公共域名')
  const root = path.resolve(directory)
  async function ensureDirectory() {
    await fs.mkdir(root, { recursive: true, mode: 0o700 })
    const info = await fs.lstat(root)
    if (info.isSymbolicLink() || !info.isDirectory())
      throw new Error('媒体目录无效')
    await fs.chmod(root, 0o700)
  }
  let active = 0
  async function limited(operation) {
    if (active >= 4) throw new BusinessError('图片服务繁忙，请稍后重试')
    active++
    try {
      return await operation()
    } finally {
      active--
    }
  }
  return {
    async save(base64) {
      return limited(async () => {
        if (typeof base64 !== 'string' || base64.length > 2800000)
          throw new BusinessError('图片大小最多2MB')
        if (
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
            base64
          )
        )
          throw new BusinessError('图片格式无效')
        const bytes = Buffer.from(base64, 'base64')
        if (bytes.length > 2097152) throw new BusinessError('图片大小最多2MB')
        const png =
          bytes.length >= 8 &&
          bytes
            .subarray(0, 8)
            .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        const jpeg =
          bytes.length >= 3 &&
          bytes[0] === 255 &&
          bytes[1] === 216 &&
          bytes[2] === 255
        if (!png && !jpeg) throw new BusinessError('仅支持PNG与JPEG图片格式')
        let output
        try {
          output = await sharp(bytes, { limitInputPixels: 16000000 })
            .rotate()
            .resize({
              width: 1600,
              height: 1600,
              fit: 'inside',
              withoutEnlargement: true,
            })
            .jpeg({ quality: 85 })
            .toBuffer()
        } catch {
          throw new BusinessError('图片格式或尺寸无效')
        }
        if (output.length > 8388608) throw new BusinessError('图片输出过大')
        const name = createHash('sha256').update(output).digest('hex') + '.jpg'
        await ensureDirectory()
        try {
          await fs.writeFile(path.join(root, name), output, {
            flag:
              constants.O_CREAT |
              constants.O_EXCL |
              constants.O_WRONLY |
              constants.O_NOFOLLOW,
            mode: 0o600,
          })
        } catch (error) {
          if (error.code !== 'EEXIST') throw error
          const info = await fs.lstat(path.join(root, name))
          if (!info.isFile() || info.isSymbolicLink())
            throw new Error('媒体目标无效')
        }
        return origin.origin + '/media/' + name
      })
    },
    async read(name) {
      return limited(async () => {
        if (!/^[a-f0-9]{64}\.jpg$/.test(name)) return null
        try {
          await ensureDirectory()
          const file = await fs.open(
            path.join(root, name),
            constants.O_RDONLY | constants.O_NOFOLLOW
          )
          try {
            const info = await file.stat()
            if (!info.isFile() || info.size > 8388608) return null
            return await file.readFile()
          } finally {
            await file.close()
          }
        } catch (error) {
          if (['ENOENT', 'ELOOP'].includes(error.code)) return null
          throw error
        }
      })
    },
  }
}
module.exports = { createMedia }
