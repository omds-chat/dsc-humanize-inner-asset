#!/usr/bin/env node
/**
 * 整站签名侧车校验自检。
 *
 * 覆盖:
 * - 合法侧车放行(根目录与嵌套目录);
 * - 缺失目标、非签名扩展名目标、目录目标与非法路径(绝对路径、反斜杠、空段、. / .. 段)拒绝;
 * - 符号链接(最终文件与中间目录)拒绝;
 * - 源码树与默认构建校验拒绝包内 .sig 侧车;
 * - 签名后的发布校验必须显式允许侧车,并仍拒绝额外非签名文件与孤儿 .sig;
 * - verify-site --unsigned 仍拒绝带 .sig 的签名后目录、接受未签名目录。
 *
 * 本脚本只用仓库源码与临时夹具,不生成、不读取任何私钥或证书。
 */
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyCollection } from './lib/collection-verify.mjs'
import { generatePackageManifests } from './lib/manifest.mjs'
import { isSiteSignatureSidecar } from './lib/site-signature-sidecar.mjs'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(SCRIPT_DIR, '..')
const TEMP_ROOT = join(REPO_ROOT, 'temp')
const SIGNED_EXTENSIONS = new Set(['.json', '.html', '.js', '.css'])
const failures = []
let checks = 0

function check(condition, label) {
  checks += 1
  if (!condition) failures.push(label)
}

function runNode(script, args) {
  return spawnSync(process.execPath, [join(REPO_ROOT, script), ...args], { encoding: 'utf8' })
}

function addMockSidecars(root) {
  let count = 0
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(abs)
        continue
      }
      if (!entry.isFile()) continue
      if (entry.name === 'manifest.json') continue
      if (!SIGNED_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue
      writeFileSync(abs + '.sig', 'MOCK_CMS_SIGNATURE')
      count += 1
    }
  }
  walk(root)
  return count
}

function prepareCollectionFixture(dir) {
  mkdirSync(dir, { recursive: true })
  for (const name of ['assets', 'certs', 'specs', 'schemas']) {
    cpSync(join(REPO_ROOT, name), join(dir, name), { recursive: true })
  }
  for (const name of ['meta.json', 'assets.json', 'tags.json']) {
    cpSync(join(REPO_ROOT, name), join(dir, name))
  }
}

function main() {
  mkdirSync(TEMP_ROOT, { recursive: true })
  const runDir = mkdtempSync(join(TEMP_ROOT, 'selftest-sidecars-'))
  try {
    const base = join(runDir, 'base')
    mkdirSync(base)
    writeFileSync(join(base, 'asset.json'), '{}')
    writeFileSync(join(base, 'asset.json.sig'), 'MOCK')
    mkdirSync(join(base, 'injection'))
    writeFileSync(join(base, 'injection', 'item.json'), '{}')
    writeFileSync(join(base, 'injection', 'item.json.sig'), 'MOCK')
    writeFileSync(join(base, 'README.md'), '# README')
    writeFileSync(join(base, 'README.md.sig'), 'MOCK')
    mkdirSync(join(base, 'dir.json'))
    writeFileSync(join(base, 'dir.json.sig'), 'MOCK')

    check(isSiteSignatureSidecar('asset.json.sig', base), '根目录合法侧车应放行')
    check(isSiteSignatureSidecar('injection/item.json.sig', base), '嵌套目录合法侧车应放行')
    check(!isSiteSignatureSidecar('README.md.sig', base), '目标扩展名不在签名覆盖范围应拒绝')
    check(!isSiteSignatureSidecar('missing.json.sig', base), '目标文件不存在应拒绝')
    check(!isSiteSignatureSidecar('dir.json.sig', base), '目标不是普通文件应拒绝')
    check(!isSiteSignatureSidecar('asset.json', base), '非 .sig 路径应拒绝')
    check(!isSiteSignatureSidecar('../outside/target.json.sig', base), '.. 越界段应拒绝')
    check(!isSiteSignatureSidecar('injection/../asset.json.sig', base), '中间 .. 段应拒绝')
    check(!isSiteSignatureSidecar('./asset.json.sig', base), '. 段应拒绝')
    check(!isSiteSignatureSidecar('injection//item.json.sig', base), '空段应拒绝')
    check(!isSiteSignatureSidecar('injection\\item.json.sig', base), '反斜杠应拒绝')
    check(!isSiteSignatureSidecar(join(base, 'asset.json.sig'), base), '绝对路径应拒绝')
    check(!isSiteSignatureSidecar('C:asset.json.sig', base), '盘符相对路径应拒绝')
    check(!isSiteSignatureSidecar('asset.json.sig' + String.fromCharCode(0), base), 'NUL 字符应拒绝')
    check(!isSiteSignatureSidecar('asset.json.sig', join(runDir, 'missing-base')), '不存在的 baseDir 应拒绝')

    const outside = join(runDir, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, 'target.json'), '{}')
    let symlinkTested = 0
    try {
      symlinkSync(join(outside, 'target.json'), join(base, 'escape.json'), 'file')
      check(!isSiteSignatureSidecar('escape.json.sig', base), '目标文件为符号链接应拒绝')
      symlinkTested += 1
    } catch (error) {
      if (!['EPERM', 'EACCES', 'ENOSYS', 'EINVAL'].includes(error.code)) throw error
    }
    try {
      symlinkSync(outside, join(base, 'linked-dir'), process.platform === 'win32' ? 'junction' : 'dir')
      check(!isSiteSignatureSidecar('linked-dir/target.json.sig', base), '中间目录为符号链接应拒绝')
      symlinkTested += 1
    } catch (error) {
      if (!['EPERM', 'EACCES', 'ENOSYS', 'EINVAL'].includes(error.code)) throw error
    }
    if (symlinkTested === 0) {
      process.stdout.write('[警告] 当前平台不允许创建符号链接,跳过符号链接拒绝用例' + String.fromCharCode(10))
    }

    const source = join(runDir, 'source')
    prepareCollectionFixture(source)
    const sourceResult = verifyCollection(source, { specDir: source })
    check(sourceResult.ok, '干净源码树夹具应通过校验')

    const unsignedDist = join(runDir, 'dist-unsigned')
    mkdirSync(unsignedDist)
    for (const name of ['assets', 'certs']) {
      cpSync(join(source, name), join(unsignedDist, name), { recursive: true })
    }
    for (const name of ['meta.json', 'assets.json', 'tags.json']) {
      cpSync(join(source, name), join(unsignedDist, name))
    }
    generatePackageManifests({ root: unsignedDist, packages: sourceResult.packages })

    const unsignedCheck = runNode('scripts/verify-site.mjs', ['--dir', unsignedDist, '--unsigned'])
    check(unsignedCheck.status === 0, 'verify-site --unsigned 应接受未签名发布目录')

    const dist = join(runDir, 'dist-signed')
    cpSync(unsignedDist, dist, { recursive: true })
    const sidecarCount = addMockSidecars(dist)
    check(sidecarCount > 0, '夹具应生成模拟整站签名侧车')

    const strictDefault = verifyCollection(dist, { specDir: source, requireManifests: true })
    check(!strictDefault.ok, '默认严格模式应拒绝含整站签名侧车的发布目录')
    const releaseExplicit = verifyCollection(dist, {
      specDir: source, requireManifests: true, allowSiteSignatureSidecars: true,
    })
    check(releaseExplicit.ok && releaseExplicit.errorCount === 0, '显式发布模式应放行合法整站签名侧车')

    const strictCli = runNode('scripts/verify-collection.mjs', ['--dir', dist, '--spec-dir', source, '--require-manifests'])
    check(strictCli.status === 1, 'verify-collection 默认应拒绝含侧车的发布目录')
    const releaseCli = runNode('scripts/verify-collection.mjs', [
      '--dir', dist, '--spec-dir', source, '--require-manifests', '--allow-site-signature-sidecars',
    ])
    check(releaseCli.status === 0, 'verify-collection 显式发布标志应放行合法侧车')

    const signedUnsignedCheck = runNode('scripts/verify-site.mjs', ['--dir', dist, '--unsigned'])
    check(signedUnsignedCheck.status === 1, 'verify-site --unsigned 应拒绝带 .sig 的签名后目录')

    const badSource = join(runDir, 'source-with-sidecar')
    cpSync(source, badSource, { recursive: true })
    writeFileSync(join(badSource, 'assets', 'omds-chat', 'dsc-humanize-assistant', '0.1.0', 'asset.json.sig'), 'MOCK')
    const badSourceResult = verifyCollection(badSource, { specDir: badSource })
    check(!badSourceResult.ok, '源码树含整站签名侧车应被拒绝')

    const extraDist = join(runDir, 'dist-extra-file')
    cpSync(dist, extraDist, { recursive: true })
    writeFileSync(join(extraDist, 'assets', 'omds-chat', 'dsc-humanize-assistant', '0.1.0', 'stray.txt'), 'not signed')
    const extraResult = verifyCollection(extraDist, {
      specDir: source, requireManifests: true, allowSiteSignatureSidecars: true,
    })
    check(!extraResult.ok, '发布模式仍应拒绝额外非签名文件')

    const orphanDist = join(runDir, 'dist-orphan-sig')
    cpSync(dist, orphanDist, { recursive: true })
    writeFileSync(join(orphanDist, 'assets', 'omds-chat', 'dsc-humanize-assistant', '0.1.0', 'ghost.json.sig'), 'MOCK')
    const orphanResult = verifyCollection(orphanDist, {
      specDir: source, requireManifests: true, allowSiteSignatureSidecars: true,
    })
    check(!orphanResult.ok, '发布模式仍应拒绝无目标文件的孤儿 .sig')
  } finally {
    rmSync(runDir, { recursive: true, force: true })
  }

  if (failures.length > 0) {
    for (const item of failures) process.stdout.write('失败: ' + item + String.fromCharCode(10))
    process.stdout.write('侧车自检未通过,' + String(failures.length) + ' 项不符合预期' + String.fromCharCode(10))
    return 1
  }
  process.stdout.write('侧车自检通过,' + String(checks) + ' 项断言覆盖侧车路径与发布校验模式' + String.fromCharCode(10))
  return 0
}

try {
  process.exitCode = main()
} catch (error) {
  process.stderr.write('侧车自检异常:' + (error && error.stack ? error.stack : String(error)) + String.fromCharCode(10))
  process.exitCode = 1
}
