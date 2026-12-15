/**
 * 整站签名的 OpenSSL 封装与目录工具。
 *
 * 只做两件事: 把 dist/ 内的字节交给 openssl 生成或校验 CMS 分离签名,
 * 以及提供签名覆盖范围与证书信息的只读查询。本模块不生成、不签发、不替换证书,
 * 也不读取私钥之外的任何敏感材料;私钥来源由调用方通过参数或环境变量提供。
 *
 * 签名口径与组织其余合集一致:
 * - 覆盖 dist/ 内扩展名为 .html/.js/.css/.json 的文件;
 * - 逐文件生成 <文件>.sig,单独写出并签名 web_files.json,证书副本写入 dist/eec.pem;
 * - 固定 openssl cms -sign -binary -md sha512 -outform DER -nocerts -noattr,
 *   验签侧固定 -inform DER 并显式指定 -md sha512。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'

/** 站点根下的证书副本名 */
export const EEC_CERT_FILE = 'eec.pem'
/** 整站签名清单文件名 */
export const WEB_MANIFEST_FILE = 'web_files.json'
/** 整站签名清单结构版本 */
export const WEB_MANIFEST_SCHEMA = 1
/** 整站签名覆盖的扩展名: 代码与数据文件全部纳入 */
export const SITE_SIGNED_EXTENSIONS = ['.html', '.js', '.css', '.json']
/** 需要的最低 OpenSSL 主版本号 */
export const MIN_OPENSSL_MAJOR = 3

const OPENSSL_BIN = process.env.OPENSSL_BIN || 'openssl'
const NEWLINE = String.fromCharCode(10)

/** 站点签名相关错误;message 面向人阅读,stderr 保留 openssl 输出便于排查。 */
export class SiteSigningError extends Error {
  constructor(message, details = {}) {
    super(message)
    this.name = 'SiteSigningError'
    this.stderr = details.stderr || null
  }
}

function head(text, lines = 3) {
  return String(text || '')
    .split(NEWLINE)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, lines)
    .join(' ')
}

function runOpenSsl(args, options = {}) {
  const allowFailure = options.allowFailure === true
  const result = spawnSync(OPENSSL_BIN, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (result.error) {
    if (result.error.code === 'ENOENT') {
      throw new SiteSigningError('无法执行 ' + OPENSSL_BIN + ',请确认 OpenSSL ' + String(MIN_OPENSSL_MAJOR) + '.0 及以上版本已安装并在 PATH 中')
    }
    throw new SiteSigningError('openssl 执行失败:' + result.error.message)
  }
  if (result.status !== 0) {
    const stderr = String(result.stderr || '') || String(result.stdout || '')
    if (allowFailure) return { ok: false, stdout: String(result.stdout || ''), stderr }
    throw new SiteSigningError('openssl ' + args[0] + ' 执行失败:' + head(stderr), { stderr })
  }
  return { ok: true, stdout: String(result.stdout || ''), stderr: String(result.stderr || '') }
}

/** 读取 OpenSSL 版本;未安装或版本输出不可解析时抛 SiteSigningError。 */
export function opensslVersion() {
  const result = runOpenSsl(['version'], { allowFailure: true })
  if (!result.ok) {
    throw new SiteSigningError('无法执行 ' + OPENSSL_BIN + ',请确认 OpenSSL ' + String(MIN_OPENSSL_MAJOR) + '.0 及以上版本已安装并在 PATH 中')
  }
  const text = result.stdout.trim()
  const match = text.match(/OpenSSL\s+(\d+)\.(\d+)\.(\d+)/)
  if (!match) throw new SiteSigningError('无法解析 OpenSSL 版本输出:' + text)
  return { text, major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) }
}

/** 要求 OpenSSL 3.0 及以上,低于该版本时抛 SiteSigningError。 */
export function requireOpenssl() {
  const version = opensslVersion()
  if (version.major < MIN_OPENSSL_MAJOR) {
    throw new SiteSigningError('需要 OpenSSL ' + String(MIN_OPENSSL_MAJOR) + '.0 及以上,当前为 ' + version.text)
  }
  return version
}

function requireFile(path, label) {
  if (typeof path !== 'string' || path.length === 0) throw new SiteSigningError(label + ' 路径为空')
  if (!existsSync(path)) throw new SiteSigningError(label + ' 不存在:' + path)
  return path
}

function ensureDirFor(filePath) {
  mkdirSync(dirname(resolve(filePath)), { recursive: true })
}

function requireOutput(filePath, label) {
  if (!existsSync(filePath)) {
    throw new SiteSigningError('openssl 未生成' + label + ':' + filePath + '(输出目录不可写或路径无效)')
  }
  return filePath
}

/**
 * 把 PEM 文本或文件路径统一成临时文件或真实路径,PEM 文本用完调用 cleanup。
 * @param {string} source PEM 文本或路径
 * @param {string} label 用于报错的名称
 * @returns {{path: string, temporary: boolean, cleanup: function(): void}}
 */
export function resolvePemSource(source, label = '私钥') {
  if (typeof source !== 'string' || source.trim().length === 0) {
    throw new SiteSigningError(label + ' 为空,请通过参数或环境变量提供 PEM 文本或文件路径')
  }
  const trimmed = source.trim()
  if (trimmed.includes('-----BEGIN')) {
    const dir = mkdtempSync(join(tmpdir(), 'dsc-site-signing-'))
    const path = join(dir, 'secret.pem')
    writeFileSync(path, trimmed.endsWith(NEWLINE) ? trimmed : trimmed + NEWLINE, { encoding: 'utf8', mode: 0o600 })
    return { path, temporary: true, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
  }
  const path = resolve(trimmed)
  if (!existsSync(path)) throw new SiteSigningError(label + ' 文件不存在:' + path)
  return { path, temporary: false, cleanup: () => {} }
}

/** 文件的 CMS 分离签名路径,即 <文件>.sig */
export function cmsSignaturePath(filePath) {
  return filePath + '.sig'
}

/** 递归列出目录内的文件,返回相对目录、以正斜杠分隔的路径。 */
export function listFilesRecursive(dir, prefix = '') {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : prefix + '/' + entry.name
    if (entry.isDirectory()) files.push(...listFilesRecursive(join(dir, entry.name), rel))
    else if (entry.isFile()) files.push(rel)
  }
  return files
}

export function toAbsolute(dir, rel) {
  return join(dir, ...rel.split('/'))
}

/** 判断是否为需要整站签名的文件: 扩展名在名单内,且不是清单自身。 */
export function isSiteSignedTarget(rel) {
  if (rel === WEB_MANIFEST_FILE) return false
  return SITE_SIGNED_EXTENSIONS.includes(extname(rel).toLowerCase())
}

/** 判断证书公钥与私钥是否配对,在签名前拦住用错私钥的情况。 */
export function certMatchesKey(certPath, keyPath) {
  requireFile(certPath, '证书')
  requireFile(keyPath, '私钥')
  const certPublic = runOpenSsl(['x509', '-in', certPath, '-noout', '-pubkey']).stdout
  const keyPublic = runOpenSsl(['pkey', '-in', keyPath, '-pubout']).stdout
  const normalize = (text) => text.replace(/\r\n/g, NEWLINE).trim()
  return normalize(certPublic) === normalize(keyPublic)
}

function readKeyUsage(certPath) {
  const result = runOpenSsl(['x509', '-in', certPath, '-noout', '-ext', 'keyUsage'], { allowFailure: true })
  if (!result.ok) return []
  const body = result.stdout.split(NEWLINE).slice(1).join(' ')
  return body.split(',').map((item) => item.trim()).filter((item) => item.length > 0)
}

function readBasicConstraints(certPath) {
  const result = runOpenSsl(['x509', '-in', certPath, '-noout', '-ext', 'basicConstraints'], { allowFailure: true })
  if (!result.ok) return { present: false, ca: null }
  const text = result.stdout.replace(/\s+/g, ' ').trim()
  const match = text.match(/CA\s*:\s*(TRUE|FALSE)/i)
  return { present: true, ca: match ? match[1].toUpperCase() === 'TRUE' : null }
}

/** 读取证书可读信息,供签名前检查和报告输出使用。 */
export function describeCertificate(certPath) {
  requireFile(certPath, '证书')
  const result = runOpenSsl(['x509', '-in', certPath, '-noout', '-subject', '-issuer', '-serial', '-startdate', '-enddate', '-fingerprint', '-sha256'])
  const field = (name) => {
    const match = result.stdout.match(new RegExp('^' + name + '=(.*)$', 'm'))
    return match ? match[1].trim() : null
  }
  const basic = readBasicConstraints(certPath)
  const checkEnd = runOpenSsl(['x509', '-in', certPath, '-noout', '-checkend', '0'], { allowFailure: true })
  return {
    subject: field('subject'),
    issuer: field('issuer'),
    serial: field('serial'),
    notBefore: field('notBefore'),
    notAfter: field('notAfter'),
    fingerprint: field('sha256 Fingerprint'),
    keyUsage: readKeyUsage(certPath),
    isCa: basic.ca,
    hasBasicConstraints: basic.present,
    validNow: checkEnd.ok,
  }
}

/** 判断 keyUsage 列表是否包含 digitalSignature。 */
export function hasDigitalSignature(keyUsage) {
  return Array.isArray(keyUsage) && keyUsage.some((item) => item.toLowerCase().replace(/\s+/g, '') === 'digitalsignature')
}

/**
 * 用 EEC 对文件生成 CMS 分离签名,输出到 <文件>.sig。
 * 固定 -binary -md sha512 -outform DER -nocerts -noattr,与验签侧显式对齐。
 */
export function signFileCms(filePath, eecCertPath, eecKeyPath, options = {}) {
  requireOpenssl()
  requireFile(filePath, '待签名文件')
  requireFile(eecCertPath, 'EEC 证书')
  requireFile(eecKeyPath, 'EEC 私钥')
  const sigPath = options.out || cmsSignaturePath(filePath)
  ensureDirFor(sigPath)
  runOpenSsl([
    'cms', '-sign', '-binary', '-md', 'sha512', '-outform', 'DER',
    '-in', filePath, '-out', sigPath, '-signer', eecCertPath, '-inkey', eecKeyPath, '-nocerts', '-noattr',
  ])
  return requireOutput(sigPath, 'CMS 签名')
}

/** 校验 CMS 分离签名,并用根证书校验 EEC 链。 */
export function verifyFileCms(filePath, sigPath, rootCertPath, eecCertPath) {
  if (!existsSync(filePath)) return { ok: false, reason: '被签名文件不存在:' + filePath }
  if (!existsSync(sigPath)) return { ok: false, reason: '签名文件不存在:' + sigPath }
  if (!existsSync(rootCertPath)) return { ok: false, reason: '根证书不存在:' + rootCertPath }
  if (!existsSync(eecCertPath)) return { ok: false, reason: 'EEC 证书不存在:' + eecCertPath }
  const result = runOpenSsl(
    ['cms', '-verify', '-binary', '-md', 'sha512', '-inform', 'DER', '-in', sigPath, '-content', filePath, '-CAfile', rootCertPath, '-certfile', eecCertPath],
    { allowFailure: true },
  )
  if (result.ok) return { ok: true, reason: null }
  return { ok: false, reason: head(result.stderr || result.stdout, 2) || 'openssl cms -verify 失败' }
}

/** 只校验 CMS 分离签名完整性,不校验证书链(-noverify),用于本地快速自检。 */
export function verifyFileCmsNoChain(filePath, sigPath, eecCertPath) {
  if (!existsSync(filePath)) return { ok: false, reason: '被签名文件不存在:' + filePath }
  if (!existsSync(sigPath)) return { ok: false, reason: '签名文件不存在:' + sigPath }
  if (!existsSync(eecCertPath)) return { ok: false, reason: 'EEC 证书不存在:' + eecCertPath }
  const result = runOpenSsl(
    ['cms', '-verify', '-binary', '-md', 'sha512', '-inform', 'DER', '-in', sigPath, '-content', filePath, '-certfile', eecCertPath, '-noverify'],
    { allowFailure: true },
  )
  if (result.ok) return { ok: true, reason: null }
  return { ok: false, reason: head(result.stderr || result.stdout, 2) || 'openssl cms -verify 失败' }
}

/** 用根证书校验某张证书的签发链。 */
export function verifyChain(certPath, rootCertPath) {
  if (!existsSync(certPath)) return { ok: false, reason: '证书不存在:' + certPath }
  if (!existsSync(rootCertPath)) return { ok: false, reason: '根证书不存在:' + rootCertPath }
  const result = runOpenSsl(['verify', '-CAfile', rootCertPath, certPath], { allowFailure: true })
  if (result.ok) return { ok: true, reason: null }
  const text = String(result.stderr || '') + String(result.stdout || '')
  const lines = text.split(NEWLINE).map((item) => item.trim()).filter((item) => item.length > 0).slice(0, 2)
  return { ok: false, reason: lines.join(' ') || 'openssl verify 失败' }
}

