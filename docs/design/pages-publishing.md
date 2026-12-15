# Pages 整站签名与发布

> 面向本仓库的维护者与发布方。本文说明合集 `dist/` 的整站签名脚本、验签脚本、CI 发布流程、所需 secrets 以及本地无敏感材料时的验证方式。站点文件来源与分支结构见 [Pages 环境文件结构与分支结构](pages-artifacts.md),信任边界与签名语义见 [收录模式与信任锚](collection-and-trust.md)。

## 一、范围与边界

本仓库提供把 `dist/` 构建产物变成可发布签名站点的脚本与工作流:本地代码负责无敏感材料检查、签名与验签逻辑以及工作流编排;真实签名依赖发布方提供的 secret,真实部署依赖仓库 Pages 配置与工作流运行。具体由以下文件承担:

| 文件 | 职责 |
|:---:|:---|
| [scripts/sign-site.mjs](../../scripts/sign-site.mjs) | 用合集 EEC 私钥对 `dist/` 做整站签名,写出逐文件 `.sig`、`web_files.json` 与其签名、`eec.pem` |
| [scripts/verify-site.mjs](../../scripts/verify-site.mjs) | 校验整站签名、清单结构、签名覆盖面、孤儿签名与证书链;`--unsigned` 检查未签名构建产物 |
| [scripts/lib/site-signing.mjs](../../scripts/lib/site-signing.mjs) | 整站签名共用的 openssl 封装、签名覆盖范围与证书信息读取 |
| [scripts/selftest-site-sidecars.mjs](../../scripts/selftest-site-sidecars.mjs) | 用临时夹具验证侧车路径防御性规则、源码树严格模式与发布校验显式允许模式 |
| [.github/workflows/verify-and-build.yml](../../.github/workflows/verify-and-build.yml) | 校验、构建、未签名检查、签名、签名后复核与 Pages 部署 |

边界保持不变:

- 不生成、不签发、不续签、不替换任何证书;签名只用仓库 `certs/` 中已有的公开证书与发布方提供的 EEC 私钥。
- 私钥不入库、不进仓库普通变量,只由 CI secret 或本地调用方通过环境变量、参数提供。
- 资产包不做代码签名;整站签名只覆盖页面与索引数据文件,包层清单 `manifest.json` 由同一轮整站签名生成 `manifest.json.sig`。
- `dist/` 不进版本库;签名产物只在构建与发布过程中产生,不在仓库源码树里保留 `.sig`、`web_files.json` 或 `eec.pem`。

## 二、所需的 secrets 与发布方动作

| 项目 | 内容 | 来源 |
|:---:|:---|:---|
| 必需的 secret | `DSC_HUMANIZE_INNER_ASSET_EEC_SECRET` | 合集 EEC 私钥 PEM 文本,由发布方配置到 GitHub 仓库 secrets |
| 公开证书 | `certs/dsc-humanize-inner-asset/dsc-humanize-inner-asset-eec.crt` | 仓库内已有,随仓库版本历史固定 |
| 公开信任锚 | `certs/dsc-humanize/dsc-humanize-root-ca.crt` | 仓库内已有,用于验签时校验证书链 |

不需要额外提供根 CA 私钥、EEC 证书 secret 或任何生成证书的步骤;根私钥不出现在本仓库与 CI 中。

发布方需要完成的人类动作:

- 在 GitHub 仓库中配置 secret `DSC_HUMANIZE_INNER_ASSET_EEC_SECRET`,值为合集 EEC 私钥的 PEM 文本。
- 在仓库 Pages 设置中把发布源设为 GitHub Actions(工作流使用 `actions/configure-pages` 与 `actions/deploy-pages`)。
- 修改证书或私钥时只更新仓库公开证书与对应 secret,不改动签名脚本逻辑;证书路径变化时同步更新工作流中的 `--eec` 参数。

工作流触发方式:推送到 `main` 且命中工作流 `paths` 过滤,或手动执行 `workflow_dispatch`。流程顺序为 `verify`、`build`、`deploy`;`build` 作业完成校验、构建、未签名检查、未签名 artifact 上传、整站签名、签名后复核和 Pages artifact 上传,`deploy` 作业只负责部署。

缺少 secret 时签名步骤以非零状态退出,不会部署未签名产物;已上传的 `dist-unsigned` artifact 仅用于排查,不是发布内容。

## 三、签名内容与形状

### 3.1 覆盖范围

整站签名覆盖 `dist/` 内扩展名为 `.json`、`.html`、`.js`、`.css` 的全部文件:

- 根索引与统计:`meta.json`、`assets.json`、`tags.json`、`build-info.json`;
- 资产数据:`assets/` 下各作者清单、包清单、版本清单、`asset.json` 与内容 JSON;
- 包层清单:`assets/<author>/<id>/manifest.json` 也在这个范围内,签名为 `manifest.json.sig`;
- 签名清单 `web_files.json` 不列入自身,单独由 `web_files.json.sig` 签名。

整站签名会在每个被签名文件旁生成 `<文件>.sig` 侧车;这些侧车是发布签名产物,不是资产包内容。源码树校验、构建读取与未签名发布检查默认严格,包内出现 `.sig` 侧车会被拒绝;只有签名后的发布目录校验显式传入 `--allow-site-signature-sidecars` 时,资产包校验与包层清单校验才忽略目标文件真实存在、路径安全且目标扩展名属于签名覆盖范围的合法侧车;其它未登记文件、目标不存在的 `.sig`、目标扩展名不在覆盖范围的 `.sig` 以及含非法路径段或符号链接的侧车仍会被校验拒绝。

`.md`、`.crt`、`.pub`、`.pem`、`.sig`、`favicon.ico` 不在逐文件签名覆盖范围内;`certs/` 目录作为公开材料原样复制,并由证书链校验而不是由签名清单担保。

### 3.2 产物

| 产物 | 内容 |
|:---:|:---|
| `<文件>.sig` | 每个被签名文件的 CMS 分离签名,`openssl cms -sign -binary -md sha512 -outform DER -nocerts -noattr` |
| `web_files.json` | `{ "schemaVersion": 1, "files": [相对路径...] }`,文件按字典序排列,只列逐文件签名的目标 |
| `web_files.json.sig` | 整站签名清单自身的 CMS 分离签名 |
| `eec.pem` | 合集 EEC 证书副本,由仓库公开证书 `certs/dsc-humanize-inner-asset/dsc-humanize-inner-asset-eec.crt` 复制而来 |

签名与验签两侧都显式指定摘要算法与 DER 格式;验签使用 `-inform DER -CAfile <根证书> -certfile <EEC 证书>`,不依赖 OpenSSL 默认摘要。签名脚本在写出前会核对证书与私钥配对、证书有效期、`keyUsage` 含 `digitalSignature`、`basicConstraints` 为 `CA:FALSE`,并清理源文件已不存在的孤儿 `.sig`。

## 四、本地验证

无敏感材料时可完成的操作:

```bash
node scripts/verify-collection.mjs --dir .
node scripts/build-collection.mjs --dir . --out dist
node scripts/selftest-site-sidecars.mjs
node scripts/verify-site.mjs --dir dist --unsigned
node scripts/sign-site.mjs --dir dist --dry-run
```

- `--unsigned` 只检查未签名构建产物:目录里不得存在 `.sig`、`web_files.json` 与 `eec.pem`,并且必须存在可签名目标;不需要私钥,也不需要 OpenSSL。
- `selftest-site-sidecars.mjs` 只使用仓库源码夹具与临时目录,验证合法侧车放行、非法路径/符号链接拒绝、源码树含侧车被拒绝、发布模式显式放行与 `--unsigned` 仍拒绝签名后目录。
- `--dry-run` 只读取公开证书并列出待签名文件清单,不读取私钥、不写出任何文件;检查证书信息需要本机有 OpenSSL 3.0 及以上版本。
- 真实签名与验签需要合集 EEC 私钥和 OpenSSL 3.0 及以上版本;本地真实签名命令为 `node scripts/sign-site.mjs --dir dist --require-key`,验签命令为 `node scripts/verify-site.mjs --dir dist --root-ca certs/dsc-humanize/dsc-humanize-root-ca.crt`。私钥只通过 `DSC_HUMANIZE_INNER_ASSET_EEC_SECRET` 或 `--key` 传入,不要写入文件或日志。
- 签名后还需运行 `node scripts/verify-collection.mjs --dir dist --spec-dir . --require-manifests --require-manifest-signatures --allow-site-signature-sidecars`,确保包层清单齐全且带签名,并显式允许合法整站签名侧车。

## 五、失败语义

| 情形 | 行为 |
|:---:|:---|
| 缺私钥或证书 | 签名脚本默认只警告并保持 `dist/` 未签名(适合本地调试);带 `--require-key` 时以非零状态退出,CI 使用该参数 |
| 证书与私钥不配对、证书过期、`keyUsage` 不符、`CA` 非 `FALSE` | 签名脚本在写出任何签名前失败 |
| 缺少 `web_files.json`、`eec.pem` 或某个 `.sig` | 验签脚本报告失败并以非零状态退出 |
| 给出 `--root-ca` 但链校验不通过 | 验签脚本报告证书链校验失败 |
| 某个 `.html/.js/.css/.json` 未出现在 `web_files.json` 中 | 验签脚本报告覆盖缺口并失败 |
| `web_files.json` 清单路径不安全、重复、条目不是签名目标或列出的文件不存在 | 验签脚本报告失败 |
| 存在源文件已不存在的孤儿 `.sig`,或签名对应的文件未列入清单 | 验签脚本报告失败 |
| 未签名产物里混入 `.sig`、`web_files.json` 或 `eec.pem` | `--unsigned` 检查失败 |
| 源码树、构建读取或未签名发布目录出现 `.sig` 侧车 | 默认严格校验报错;只有签名后的发布校验显式传入 `--allow-site-signature-sidecars` 才放行合法侧车 |
| 侧车路径含绝对路径、反斜杠、空段、`.`/`..` 段、越出 baseDir 或符号链接 | 侧车判定返回 false,不按侧车豁免,继续按未登记文件/非法包内容处理 |

任何失败都不应被当作成功发布;工作流只有在签名与签名后复核全部通过后才上传 Pages artifact 并部署。

## 六、与消费方的关系

`dsc-humanize` 资产市场按来源 base_url 读取 `meta.json`、`assets.json` 与包目录;证书尝试路径包括 `certs/<合集 id>/<合集 id>-eec.crt`、`certs/<合集 id>-eec.crt` 与 `eec.pem`,本仓库的发布产物同时提供前两种路径中的第一项与 `eec.pem`。站点根仍然是数据与证书,不要求 HTML 入口页。

当前未包含吊销材料分发、站点级版本快照或回滚机制;这些仍按 [收录模式与信任锚](collection-and-trust.md) 的未定稿事项处理。

## 七、验证边界与发布方确认

本地代码与无敏感材料检查可以确认的范围:

- 合集校验与 `dist/` 构建的结果;
- 未签名构建产物检查(`verify-site.mjs --dir dist --unsigned`);
- 整站签名侧车路径与发布校验模式自检(`selftest-site-sidecars.mjs`);
- 公开证书可用性与待签名文件清单预演(`sign-site.mjs --dir dist --dry-run`);
- 签名脚本、验签脚本的语法与无密钥时的缺密钥、未签名失败路径;
- 文档中的相对链接与文档描述的一致性。

以下事项不能由本地脚本检查代替,需要发布方在配置后验证:

- 使用真实合集 EEC 私钥完成整站签名;私钥不入库,本文的本地无敏感材料检查不读取私钥,真实签名需要发布方提供私钥并由签名脚本在签名时使用;
- GitHub Actions 中 `DSC_HUMANIZE_INNER_ASSET_EEC_SECRET` 的注入、签名与签名后复核通过、Pages artifact 上传成功以及 `deploy-pages` 完成部署;
- 部署后的 `https://omds-chat.github.io/dsc-humanize-inner-asset/` 在 `dsc-humanize` 资产市场中的实际取件、证书链校验与签名验证结果。

本文不把本地脚本检查表述为真实签名已经完成、Pages 已经部署或消费方已经验证通过。
