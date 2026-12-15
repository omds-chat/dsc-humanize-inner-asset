#!/usr/bin/env node
/**
 * 校验整站签名,对应 sign-site.mjs。
 *
 * 校验项:
 * - web_files.json 的签名与结构;
 * - 清单列出的每个文件都存在、是签名目标且签名通过;
 * - 目录内每个 .html/.js/.css/.json 文件都出现在清单里;
 * - 不存在孤儿站点签名。
 *
 * 给出 --root-ca 时把合集 EEC 证书收进根证书形成的信任锚,做完整证书链校验;
 * 未给出时只做签名完整性校验(-noverify),适合本地快速自检。
 * --unsigned 用于刚构建完、尚未签名的 dist/: 要求没有 .sig、web_files.json 与 eec.pem,
 * 只检查签名覆盖清单,不需要任何私钥与 OpenSSL,可在无敏感材料的本地环境运行。
 * 任一失败以非零状态退出。
 *
 * 用法:
 *   node scripts/verify-site.mjs --dir dist --root-ca certs/dsc-humanize/dsc-humanize-root-ca.crt
 *   node scripts/verify-site.mjs --dir dist
 *   node scripts/verify-site.mjs --dir dist --unsigned
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  EEC_CERT_FILE,
  WEB_MANIFEST_FILE,
  WEB_MANIFEST_SCHEMA,
  cmsSignaturePath,
  isSiteSignedTarget,
  listFilesRecursive,
  requireOpenssl,
  toAbsolute,
  verifyChain,
  verifyFileCms,
  verifyFileCmsNoChain,
} from './lib/site-signing.mjs'

const NEWLINE = String.fromCharCode(10)

function usage() {
  process.stdout.write([
    '用法: node scripts/verify-site.mjs [选项]',
    '',
    '选项:',
    '  --dir <目录>       待校验目录,默认 dist',
    '  --root-ca <证书>   根证书,给出时做证书链校验',
    '  --eec <证书>       合集 EEC 证书,默认 <目录>/' + EEC_CERT_FILE,
    '  --unsigned         校验未签名构建产物: 要求无 .sig、无 ' + WEB_MANIFEST_FILE + '、无 ' + EEC_CERT_FILE,
    '  --json             以 JSON 输出结果',
    '  --help             显示本说明',
    '',
  ].join(NEWLINE))
}

function parseArgs(argv) {
  const options = { dir: 'dist', rootCa: null, eec: null, json: false, unsigned: false, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--') continue
    const separator = arg.indexOf('=')
    const flag = separator === -1 ? arg : arg.slice(0, separator)
    const inline = separator === -1 ? null : arg.slice(separator + 1)
    const take = () => {
      if (inline !== null) return inline
      index += 1
      const value = argv[index]
      if (value === undefined) throw new Error(flag + ' 缺少取值')
      return value
    }
    switch (flag) {
      case '--dir': options.dir = take(); break
      case '--root-ca': options.rootCa = take(); break
      case '--eec': options.eec = take(); break
      case '--unsigned': options.unsigned = true; break
      case '--json': options.json = true; break
      case '--help':
      case '-h': options.help = true; break
      default: throw new Error('未知参数 ' + arg)
    }
  }
  return options
}

function isSafeRelativePath(value) {
  if (typeof value !== 'string' || value.length === 0) return false
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false
  if (value.includes('\\')) return false
  const segments = value.split('/')
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
}

function readWebManifest(manifestPath) {
  let parsed
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    return { error: '清单不是合法 JSON:' + error.message }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: '清单顶层必须是对象' }
  }
  if (parsed.schemaVersion !== WEB_MANIFEST_SCHEMA) {
    return { error: 'schemaVersion 必须为 ' + String(WEB_MANIFEST_SCHEMA) + ',实际为 ' + JSON.stringify(parsed.schemaVersion) }
  }
  if (!Array.isArray(parsed.files)) return { error: 'files 必须是数组' }
  const files = []
  const seen = new Set()
  for (const item of parsed.files) {
    if (typeof item !== 'string' || item.length === 0) return { error: 'files 项必须是非空字符串' }
    if (!isSafeRelativePath(item)) return { error: 'files 含不安全路径 ' + JSON.stringify(item) }
    if (seen.has(item)) return { error: 'files 含重复路径 ' + item }
    seen.add(item)
    files.push(item)
  }
  return { files }
}

function reportFailures(failures, prefix) {
  for (const item of failures) {
    process.stdout.write(prefix + '   ' + item.file + ' -> ' + item.reason + NEWLINE)
  }
}

function main() {
  let options
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    process.stderr.write('校验失败:' + error.message + NEWLINE + NEWLINE)
    usage()
    return 2
  }
  if (options.help) {
    usage()
    return 0
  }

  const dir = resolve(options.dir)
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    process.stderr.write('校验失败:目录不存在或不是目录:' + dir + NEWLINE)
    return 2
  }

  const all = listFilesRecursive(dir).sort()
  const signedTargets = all.filter(isSiteSignedTarget)

  if (options.unsigned) {
    const failures = []
    if (existsSync(join(dir, WEB_MANIFEST_FILE))) {
      failures.push({ file: WEB_MANIFEST_FILE, reason: '未签名产物不应包含整站签名清单' })
    }
    if (existsSync(join(dir, EEC_CERT_FILE))) {
      failures.push({ file: EEC_CERT_FILE, reason: '未签名产物不应包含站点证书副本' })
    }
    for (const rel of all) {
      if (rel.endsWith('.sig')) failures.push({ file: rel, reason: '未签名产物不应包含签名文件' })
    }
    if (signedTargets.length === 0) {
      failures.push({ file: dir, reason: '目录下没有可签名的 .html/.js/.css/.json 文件' })
    }
    if (options.json) {
      process.stdout.write(JSON.stringify({
        dir, mode: 'unsigned', signedFiles: signedTargets.length, failures,
      }, null, 2) + NEWLINE)
    } else {
      process.stdout.write('[校验] 目录: ' + dir + NEWLINE)
      process.stdout.write('[校验] 模式: 未签名构建产物(要求无 .sig、无 ' + WEB_MANIFEST_FILE + '、无 ' + EEC_CERT_FILE + ')' + NEWLINE)
      process.stdout.write('[校验] 待签名文件 ' + String(signedTargets.length) + ' 个,失败 ' + String(failures.length) + ' 项' + NEWLINE)
      reportFailures(failures, '[校验]')
      if (failures.length === 0) process.stdout.write('[校验] 未签名构建产物检查通过' + NEWLINE)
    }
    return failures.length === 0 ? 0 : 1
  }

  const rootCaPath = options.rootCa ? resolve(options.rootCa) : null
  const eecPath = resolve(options.eec || join(dir, EEC_CERT_FILE))
  const failures = []
  let opensslReady = true
  try {
    requireOpenssl()
  } catch (error) {
    opensslReady = false
    failures.push({ file: 'openssl', reason: error && error.message ? error.message : String(error) })
  }

  if (!existsSync(eecPath)) failures.push({ file: eecPath, reason: '合集 EEC 证书不存在' })
  if (rootCaPath !== null) {
    if (!existsSync(rootCaPath)) {
      failures.push({ file: rootCaPath, reason: '根证书不存在' })
    } else if (existsSync(eecPath)) {
      const chain = verifyChain(eecPath, rootCaPath)
      if (!chain.ok) failures.push({ file: eecPath, reason: '证书链校验失败:' + String(chain.reason) })
    }
  }

  const verifyOne = (filePath, sigPath) => {
    if (!opensslReady) return { ok: false, reason: 'OpenSSL 不可用,无法校验签名' }
    return rootCaPath === null
      ? verifyFileCmsNoChain(filePath, sigPath, eecPath)
      : verifyFileCms(filePath, sigPath, rootCaPath, eecPath)
  }

  const manifestPath = join(dir, WEB_MANIFEST_FILE)
  const listedSet = new Set()
  if (!existsSync(manifestPath)) {
    failures.push({ file: WEB_MANIFEST_FILE, reason: '整站签名清单不存在' })
  } else {
    const manifestResult = verifyOne(manifestPath, cmsSignaturePath(manifestPath))
    if (!manifestResult.ok) {
      failures.push({ file: WEB_MANIFEST_FILE, reason: '清单签名校验失败:' + String(manifestResult.reason) })
    }
    const parsed = readWebManifest(manifestPath)
    if (parsed.error) {
      failures.push({ file: WEB_MANIFEST_FILE, reason: parsed.error })
    } else {
      for (const rel of parsed.files) {
        if (!isSiteSignedTarget(rel)) {
          failures.push({ file: rel, reason: '清单条目不是整站签名的目标文件' })
          continue
        }
        listedSet.add(rel)
        const filePath = toAbsolute(dir, rel)
        if (!existsSync(filePath)) {
          failures.push({ file: rel, reason: '清单列出的文件不存在' })
          continue
        }
        const result = verifyOne(filePath, cmsSignaturePath(filePath))
        if (!result.ok) failures.push({ file: rel, reason: '签名校验失败:' + String(result.reason) })
      }
      for (const rel of signedTargets) {
        if (!listedSet.has(rel)) failures.push({ file: rel, reason: '文件未出现在整站签名清单中' })
      }
    }
  }

  for (const rel of all) {
    if (!rel.endsWith('.sig')) continue
    const target = rel.slice(0, -'.sig'.length)
    if (!existsSync(toAbsolute(dir, target))) {
      failures.push({ file: rel, reason: '签名对应的文件不存在' })
    } else if (target !== WEB_MANIFEST_FILE && listedSet.size > 0 && !listedSet.has(target)) {
      failures.push({ file: rel, reason: '签名对应的文件未列入整站签名清单' })
    }
  }

  if (options.json) {
    process.stdout.write(JSON.stringify({
      dir,
      mode: 'signed',
      rootCaPath,
      eecPath,
      signedFiles: signedTargets.length,
      chainChecked: rootCaPath !== null,
      failures,
    }, null, 2) + NEWLINE)
  } else {
    process.stdout.write('[校验] 目录: ' + dir + NEWLINE)
    process.stdout.write('[校验] 证书链: ' + (rootCaPath === null ? '未校验(缺少 --root-ca)' : '已用 ' + rootCaPath + ' 校验') + NEWLINE)
    process.stdout.write('[校验] 已校验 ' + String(signedTargets.length) + ' 个签名文件,失败 ' + String(failures.length) + ' 项' + NEWLINE)
    reportFailures(failures, '[校验]')
    if (failures.length === 0) process.stdout.write('[校验] 全部签名校验通过' + NEWLINE)
  }
  return failures.length === 0 ? 0 : 1
}

try {
  process.exitCode = main()
} catch (error) {
  process.stderr.write('校验失败:' + (error && error.message ? error.message : String(error)) + NEWLINE)
  process.exitCode = 1
}
