/**
 * 整站签名侧车文件判定。
 *
 * 整站签名会为 dist/ 内每个 .json/.html/.js/.css 文件在同目录生成 <文件>.sig。
 * 这些 .sig 是分发签名的副产物,不是资产包内容,也不是包层清单的登记对象。
 * 只有目标文件真实存在且扩展名属于整站签名覆盖范围的 .sig 才按侧车放行;
 * 目标不存在、目标扩展名不在覆盖范围内或路径本身不是 .sig 的文件,不会被当作侧车忽略。
 *
 * 路径只接受相对 baseDir、正斜杠分隔、无空段且不含 . 与 .. 段的路径;
 * 绝对路径、反斜杠、盘符、冒号与 NUL 一律拒绝。目标路径逐段用 lstat 检查,
 * 拒绝任何符号链接(包括中间目录的符号链接),并要求 realpath 解析后的目标仍位于 baseDir 内。
 */
import { lstatSync, realpathSync } from 'node:fs'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { SITE_SIGNED_EXTENSIONS } from './site-signing.mjs'

/** 整站签名侧车后缀,与 scripts/sign-site.mjs 的 <文件>.sig 对齐 */
export const SITE_SIGNATURE_SUFFIX = '.sig'

/** 校验侧车路径的形状并返回目标文件的路径段;不合法时返回 null。 */
function parseSidecarTarget(relPath) {
  if (typeof relPath !== 'string' || relPath.length === 0) return null
  if (relPath.includes('\\') || relPath.includes(String.fromCharCode(0))) return null
  if (isAbsolute(relPath) || relPath.startsWith('/') || /^[A-Za-z]:/.test(relPath)) return null
  if (!relPath.endsWith(SITE_SIGNATURE_SUFFIX)) return null
  const targetRel = relPath.slice(0, -SITE_SIGNATURE_SUFFIX.length)
  if (targetRel.length === 0) return null
  const segments = targetRel.split('/')
  if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..' || segment.includes(':'))) return null
  if (!SITE_SIGNED_EXTENSIONS.includes(extname(targetRel).toLowerCase())) return null
  return segments
}

/** 目标解析结果是否仍在 baseDir 解析结果之内。 */
function isWithinBase(baseReal, targetReal) {
  const rel = relative(baseReal, targetReal)
  return rel.length > 0 && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

/**
 * 判断相对 baseDir 的路径是否是整站签名的合法侧车文件。
 * @param {string} relPath 相对 baseDir、以正斜杠分隔的文件路径
 * @param {string} baseDir 包目录、作者目录或 dist 根目录
 * @returns {boolean}
 */
export function isSiteSignatureSidecar(relPath, baseDir) {
  const segments = parseSidecarTarget(relPath)
  if (segments === null) return false
  if (typeof baseDir !== 'string' || baseDir.length === 0) return false
  let baseReal
  try {
    baseReal = realpathSync(resolve(baseDir))
  } catch {
    return false
  }
  let current = baseReal
  for (let index = 0; index < segments.length; index += 1) {
    current = join(current, segments[index])
    let stats
    try {
      stats = lstatSync(current)
    } catch {
      return false
    }
    if (stats.isSymbolicLink()) return false
    if (index === segments.length - 1) {
      if (!stats.isFile()) return false
    } else if (!stats.isDirectory()) {
      return false
    }
  }
  try {
    return isWithinBase(baseReal, realpathSync(current))
  } catch {
    return false
  }
}
