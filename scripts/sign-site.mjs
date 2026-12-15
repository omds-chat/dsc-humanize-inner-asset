#!/usr/bin/env node
/**
 * 整站签名: 用合集 EEC 私钥对 dist/ 内的代码与数据文件生成 CMS 分离签名。
 *
 * 覆盖 dist/ 内全部 .html/.js/.css/.json 文件(含每个包目录的 manifest.json),
 * 逐文件生成 <文件>.sig;随后写出并签名 web_files.json,并把合集 EEC 证书复制为
 * dist/eec.pem。签名是对文件原始字节的 CMS 分离签名,固定
 * -binary -md sha512 -outform DER -nocerts -noattr,与验签侧显式对齐摘要算法。
 *
 * 私钥只从环境变量 DSC_HUMANIZE_INNER_ASSET_EEC_SECRET 或 --key 读取;证书从 --eec
 * 读取,默认使用仓库 certs/ 下的合集 EEC 证书。两者都可以是 PEM 文本或文件路径。
 * 缺私钥或证书时不写出任何签名,只在日志里警告并返回 0,方便本地调试;
 * CI 用 --require-key 把这种缺失当作错误。--dry-run 只检查证书与待签名文件清单,
 * 不读取私钥也不写文件,可在没有敏感材料的本地环境运行。
 *
 * 本脚本不生成、不签发、不替换任何证书,只使用已有的公开证书与调用方提供的私钥。
 *
 * 用法:
 *   node scripts/sign-site.mjs --dir dist --eec certs/dsc-humanize-inner-asset/dsc-humanize-inner-asset-eec.crt
 *   DSC_HUMANIZE_INNER_ASSET_EEC_SECRET=... node scripts/sign-site.mjs --dir dist --require-key
 *   node scripts/sign-site.mjs --dir dist --dry-run
 */
import { copyFileSync, existsSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  EEC_CERT_FILE,
  WEB_MANIFEST_FILE,
  WEB_MANIFEST_SCHEMA,
  certMatchesKey,
  describeCertificate,
  hasDigitalSignature,
  isSiteSignedTarget,
  listFilesRecursive,
  requireOpenssl,
  resolvePemSource,
  signFileCms,
  toAbsolute,
} from './lib/site-signing.mjs'

const NEWLINE = String.fromCharCode(10)
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(SCRIPT_DIR, '..')
const DEFAULT_EEC_CERT_PATH = join(REPO_ROOT, 'certs', 'dsc-humanize-inner-asset', 'dsc-humanize-inner-asset-eec.crt')
const KEY_ENV = 'DSC_HUMANIZE_INNER_ASSET_EEC_SECRET'

function usage() {
  process.stdout.write([
    '用法: node scripts/sign-site.mjs [选项]',
    '',
    '选项:',
    '  --dir <目录>       待签名目录,默认 dist',
    '  --eec <证书>       EEC 证书,可为 PEM 文本或文件路径,默认仓库 certs/ 下的合集 EEC 证书',
    '  --key <私钥>       EEC 私钥,可为 PEM 文本或文件路径,优先于环境变量',
    '  --require-key      缺少私钥或证书时以非零状态退出,CI 使用',
    '  --dry-run          只检查证书与待签名文件清单,不读取私钥、不写出任何文件',
    '  --help             显示本说明',
    '',
    '环境变量:',
    '  ' + KEY_ENV + '   EEC 私钥,等价于 --key',
    '',
    '签名覆盖 .html/.js/.css/.json 文件,清单写 ' + WEB_MANIFEST_FILE + ',清单自身单独签名。',
    '',
  ].join(NEWLINE))
}

function parseArgs(argv) {
  const options = { dir: 'dist', eec: null, key: null, requireKey: false, dryRun: false, help: false }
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
      case '--eec': options.eec = take(); break
      case '--key': options.key = take(); break
      case '--require-key': options.requireKey = true; break
      case '--dry-run': options.dryRun = true; break
      case '--help':
      case '-h': options.help = true; break
      default: throw new Error('未知参数 ' + arg)
    }
  }
  return options
}

function fail(message) {
  process.stderr.write('[错误] ' + message + NEWLINE)
  return 1
}

/** 证书是否满足签名用途;返回 null 表示可用,否则返回原因。 */
function certificateProblem(info) {
  if (!info.validNow) return 'EEC 证书已过期,notAfter=' + String(info.notAfter)
  if (!hasDigitalSignature(info.keyUsage)) {
    return 'EEC 证书的 keyUsage 不含 digitalSignature,实际为 [' + String(info.keyUsage.join(', ')) + ']'
  }
  if (info.isCa !== false) return 'EEC 证书必须声明 basicConstraints CA:FALSE,实际为 ' + String(info.isCa)
  return null
}

function main() {
  let options
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    process.stderr.write('签名失败:' + error.message + NEWLINE + NEWLINE)
    usage()
    return 2
  }
  if (options.help) {
    usage()
    return 0
  }

  const dir = resolve(options.dir)
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    return fail('待签名目录不存在或不是目录:' + dir)
  }

  const certSource = String(options.eec || DEFAULT_EEC_CERT_PATH).trim()
  const keySource = String(options.key || process.env[KEY_ENV] || '').trim()
  const all = listFilesRecursive(dir).sort()
  const targets = all.filter(isSiteSignedTarget)
  if (targets.length === 0) {
    return fail('目录下没有可签名的 ' + '.html/.js/.css/.json 文件:' + dir)
  }

  if (options.dryRun) {
    let certFile = null
    try {
      requireOpenssl()
      certFile = resolvePemSource(certSource, 'EEC 证书')
      const info = describeCertificate(certFile.path)
      const problem = certificateProblem(info)
      if (problem !== null) return fail(problem)
      process.stdout.write('[预演] 目录: ' + dir + NEWLINE)
      process.stdout.write('[预演] 证书: ' + String(info.subject) + NEWLINE)
      process.stdout.write('[预演]   sha256: ' + String(info.fingerprint) + NEWLINE)
      process.stdout.write('[预演]   有效期: ' + String(info.notBefore) + ' -> ' + String(info.notAfter) + NEWLINE)
      process.stdout.write('[预演] 待签名 ' + String(targets.length) + ' 个文件:' + NEWLINE)
      for (const rel of targets) process.stdout.write('[预演]   ' + rel + NEWLINE)
      process.stdout.write('[预演] 私钥: ' + (keySource === '' ? '未提供(真实签名时必须提供)' : '已提供(预演不读取)') + NEWLINE)
      process.stdout.write('[预演] 未读取私钥,未写出任何文件' + NEWLINE)
      return 0
    } catch (error) {
      return fail(error && error.message ? error.message : String(error))
    } finally {
      if (certFile) certFile.cleanup()
    }
  }

  const missing = []
  if (keySource === '') missing.push('私钥(' + KEY_ENV + ' 或 --key)')
  if (certSource === '') missing.push('证书(--eec)')
  if (missing.length > 0) {
    const message = '缺少' + missing.join('与') + ',未对 ' + dir + ' 做整站签名'
    if (options.requireKey) return fail(message)
    process.stderr.write('[警告] ' + message + NEWLINE)
    process.stderr.write('[警告] dist/ 保持未签名状态,只适合本地调试;正式发布必须提供 EEC 私钥与证书' + NEWLINE)
    return 0
  }

  try {
    requireOpenssl()
  } catch (error) {
    return fail(error.message)
  }

  let keyFile = null
  let certFile = null
  try {
    keyFile = resolvePemSource(keySource, 'EEC 私钥')
    certFile = resolvePemSource(certSource, 'EEC 证书')
    if (!certMatchesKey(certFile.path, keyFile.path)) {
      return fail('EEC 证书与私钥不配对:' + certFile.path + ' 与 ' + keyFile.path)
    }
    const info = describeCertificate(certFile.path)
    const problem = certificateProblem(info)
    if (problem !== null) return fail(problem)

    let removed = 0
    for (const rel of all) {
      if (!rel.endsWith('.sig')) continue
      const target = rel.slice(0, -'.sig'.length)
      if (existsSync(toAbsolute(dir, target))) continue
      rmSync(toAbsolute(dir, rel), { force: true })
      removed += 1
    }

    for (const rel of targets) {
      signFileCms(toAbsolute(dir, rel), certFile.path, keyFile.path)
    }

    const manifestPath = join(dir, WEB_MANIFEST_FILE)
    writeFileSync(manifestPath, JSON.stringify({ schemaVersion: WEB_MANIFEST_SCHEMA, files: targets }, null, 2) + NEWLINE, 'utf8')
    signFileCms(manifestPath, certFile.path, keyFile.path)

    const targetEec = join(dir, EEC_CERT_FILE)
    if (resolve(targetEec) !== resolve(certFile.path)) copyFileSync(certFile.path, targetEec)

    process.stdout.write('[签名] 目录: ' + dir + NEWLINE)
    process.stdout.write('[签名] 证书: ' + String(info.subject) + NEWLINE)
    process.stdout.write('[签名]   sha256: ' + String(info.fingerprint) + NEWLINE)
    process.stdout.write('[签名]   有效期: ' + String(info.notBefore) + ' -> ' + String(info.notAfter) + NEWLINE)
    process.stdout.write('[签名] 已签名 ' + String(targets.length) + ' 个文件,输出 <文件>.sig(CMS 分离签名, -binary -md sha512 -outform DER)' + NEWLINE)
    if (removed > 0) process.stdout.write('[签名] 已清理孤儿签名 ' + String(removed) + ' 个' + NEWLINE)
    process.stdout.write('[签名] 已写出清单 ' + WEB_MANIFEST_FILE + ' 及其签名 ' + WEB_MANIFEST_FILE + '.sig' + NEWLINE)
    process.stdout.write('[签名] 已写出证书 ' + EEC_CERT_FILE + NEWLINE)
    return 0
  } catch (error) {
    return fail(error && error.message ? error.message : String(error))
  } finally {
    if (keyFile) keyFile.cleanup()
    if (certFile) certFile.cleanup()
  }
}

try {
  process.exitCode = main()
} catch (error) {
  process.stderr.write('签名失败:' + (error && error.message ? error.message : String(error)) + NEWLINE)
  process.exitCode = 1
}
