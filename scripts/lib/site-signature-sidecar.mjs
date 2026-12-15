/**
 * 整站签名侧车文件判定。
 *
 * 整站签名会为 dist/ 内每个 .json/.html/.js/.css 文件在同目录生成 <文件>.sig。
 * 这些 .sig 是分发签名的副产物,不是资产包内容,也不是包层清单的登记对象。
 * 只有目标文件真实存在且扩展名属于整站签名覆盖范围的 .sig 才按侧车放行;
 * 目标不存在、目标扩展名不在覆盖范围内或路径本身不是 .sig 的文件,不会被当作侧车忽略。
 */
import { statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { SITE_SIGNED_EXTENSIONS } from './site-signing.mjs'

/** 整站签名侧车后缀,与 scripts/sign-site.mjs 的 <文件>.sig 对齐 */
export const SITE_SIGNATURE_SUFFIX = '.sig'

/**
 * 判断相对 baseDir 的路径是否是整站签名的合法侧车文件。
 * @param {string} relPath 相对 baseDir、以正斜杠分隔的文件路径
 * @param {string} baseDir 包目录、作者目录或 dist 根目录
 * @returns {boolean}
 */
export function isSiteSignatureSidecar(relPath, baseDir) {
  if (typeof relPath !== 'string' || !relPath.endsWith(SITE_SIGNATURE_SUFFIX)) return false
  const targetRel = relPath.slice(0, -SITE_SIGNATURE_SUFFIX.length)
  if (targetRel.length === 0) return false
  if (!SITE_SIGNED_EXTENSIONS.includes(extname(targetRel).toLowerCase())) return false
  try {
    return statSync(join(baseDir, ...targetRel.split('/'))).isFile()
  } catch {
    return false
  }
}
