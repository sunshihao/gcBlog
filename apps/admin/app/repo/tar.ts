/**
 * 最小 ustar（POSIX 1003.1）写入器（bead blog-1tnx）。
 *
 * 为什么自己写：仓库里没有 `tar` 依赖，也不该为了导出一个归档去装一个
 * （多一个供应链面）。这里只实现归档需要的那一小块：普通文件条目 +
 * 结束块，够 tar/gzip/7z/GNU tar 正常解开。
 *
 * 格式要点（都是必须做的，漏一个就解不开）：
 * - 头部固定 512 字节；`name` ≤ 100 字节，超长拆进 `prefix`（≤155 字节）。
 * - `size` 是**八进制字符串**，11 位八进制 + 结尾 `\0`（或空格）。
 * - `chksum` 先按 8 个空格参与求和，再写成 6 位八进制 + `\0` + 空格。
 * - 每个条目内容补 `\0` 到 512 的倍数；归档结尾至少两个 512 字节全零块。
 */

const BLOCK = 512
const NAME_MAX = 100
const PREFIX_MAX = 155

export interface TarEntry {
  /** 归档内路径（相对，无前导 `/`）。 */
  name: string
  data: Buffer
  /** 缺省 0644。 */
  mode?: number
  /** 缺省当前时间。 */
  mtime?: Date
}

function writeOctal(buffer: Buffer, offset: number, length: number, value: number): void {
  // length 包含结尾的 \0，所以数字部分是 length - 1 位
  const text = value.toString(8).padStart(length - 1, '0').slice(-(length - 1))
  buffer.write(text, offset, 'ascii')
  buffer[offset + length - 1] = 0
}

function splitName(name: string): { name: string; prefix: string } | null {
  const bytes = Buffer.byteLength(name, 'utf8')
  if (bytes <= NAME_MAX) return { name, prefix: '' }
  // 在 `/` 处拆：prefix=目录部分，name=剩余部分
  let index = name.length
  while (index > 0) {
    index = name.lastIndexOf('/', index - 1)
    if (index <= 0) break
    const prefix = name.slice(0, index)
    const rest = name.slice(index + 1)
    if (
      Buffer.byteLength(prefix, 'utf8') <= PREFIX_MAX &&
      Buffer.byteLength(rest, 'utf8') <= NAME_MAX
    ) {
      return { name: rest, prefix }
    }
  }
  return null
}

/** 单条目的 512 字节头部。 */
export function tarHeader(name: string, size: number, mode = 0o644, mtime = new Date()): Buffer | null {
  const split = splitName(name)
  if (!split) return null

  const header = Buffer.alloc(BLOCK, 0)
  header.write(split.name, 0, 100, 'utf8')
  writeOctal(header, 100, 8, mode)
  writeOctal(header, 108, 8, 0) // uid
  writeOctal(header, 116, 8, 0) // gid
  writeOctal(header, 124, 12, size)
  writeOctal(header, 136, 12, Math.floor(mtime.getTime() / 1000))
  // 校验和字段先填空格
  header.fill(0x20, 148, 156)
  header.write('0', 156, 'ascii') // typeflag：普通文件
  header.write('ustar\0', 257, 'ascii') // magic
  header.write('00', 263, 'ascii') // version
  if (split.prefix) header.write(split.prefix, 345, 155, 'utf8')

  let sum = 0
  for (const byte of header) sum += byte
  const checksum = sum.toString(8).padStart(6, '0')
  header.write(checksum, 148, 'ascii')
  header[154] = 0
  header[155] = 0x20
  return header
}

/** 把若干条目拼成完整 tar（流式调用方自行按需分块）。 */
export function buildTar(entries: TarEntry[]): Buffer {
  const chunks: Buffer[] = []
  const skipped: string[] = []
  for (const entry of entries) {
    const header = tarHeader(entry.name, entry.data.length, entry.mode, entry.mtime)
    if (!header) {
      skipped.push(entry.name)
      continue
    }
    chunks.push(header, entry.data)
    const padding = (BLOCK - (entry.data.length % BLOCK)) % BLOCK
    if (padding > 0) chunks.push(Buffer.alloc(padding, 0))
  }
  chunks.push(Buffer.alloc(BLOCK * 2, 0))
  if (skipped.length > 0) {
    // 名字过长（>255 字节）的条目不会进归档，调用方需要把它们记进 omitted
    process.stderr.write(`[tar] skipped ${skipped.length} over-long name(s): ${skipped.join(', ')}\n`)
  }
  return Buffer.concat(chunks)
}

/** 判断一个路径能否放进 ustar（给调用方做 omitted 记账）。 */
export function canStorePath(name: string): boolean {
  return splitName(name) !== null
}

// ---------------------------------------------------------------------------
// 读取（导入用）：只支持普通文件条目，目录/链接条目跳过。
// ---------------------------------------------------------------------------

export interface TarReadEntry {
  name: string
  data: Buffer
}

function readOctal(buffer: Buffer, offset: number, length: number): number {
  const text = buffer
    .toString('ascii', offset, offset + length)
    .replace(/\0.*$/, '')
    .trim()
  if (!text) return 0
  const value = Number.parseInt(text, 8)
  return Number.isFinite(value) ? value : 0
}

function readString(buffer: Buffer, offset: number, length: number): string {
  const slice = buffer.subarray(offset, offset + length)
  const end = slice.indexOf(0)
  return (end === -1 ? slice : slice.subarray(0, end)).toString('utf8')
}

/**
 * 解析 tar。返回所有普通文件条目；遇到损坏头部直接抛错（宁可失败也不静默丢数据）。
 */
export function readTar(buffer: Buffer): TarReadEntry[] {
  const entries: TarReadEntry[] = []
  let offset = 0
  while (offset + BLOCK <= buffer.length) {
    const header = buffer.subarray(offset, offset + BLOCK)
    // 两个全零块 = 归档结束
    if (header.every((byte) => byte === 0)) break

    const storedChecksum = readOctal(header, 148, 8)
    // 校验和：把 chksum 字段当空格求和
    let sum = 0
    for (let index = 0; index < BLOCK; index += 1) {
      sum += index >= 148 && index < 156 ? 0x20 : (header[index] ?? 0)
    }
    if (storedChecksum !== 0 && storedChecksum !== sum) {
      throw new Error(`tar: bad checksum at offset ${offset} (${storedChecksum} != ${sum})`)
    }

    const size = readOctal(header, 124, 12)
    const typeflag = String.fromCharCode(header[156] ?? 0)
    const name = readString(header, 0, 100)
    const prefix = readString(header, 345, 155)
    const fullName = prefix ? `${prefix}/${name}` : name

    const dataStart = offset + BLOCK
    const dataEnd = dataStart + size
    if (dataEnd > buffer.length) {
      throw new Error(`tar: truncated entry ${fullName} (need ${size} bytes)`)
    }

    if (typeflag === '0' || typeflag === '\0') {
      entries.push({ name: fullName, data: buffer.subarray(dataStart, dataEnd) })
    }
    // 其余类型（目录 '5'、链接 '1'/'2' 等）跳过
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK
  }
  return entries
}
