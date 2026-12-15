# 资产包目录

本目录存放合集收录的全部资产包,按「作者 / 包标识 / 版本」三层组织。目录名与清单字段一一对应,校验脚本对不上就报错。

本合集只收录组织自研的资产包。未收录包时 `assets.json` 为空,本目录下只有本文件、`author_manifest.json` 与已登记的作者目录。

## 作者目录

`assets/<author>/`

- 目录名即作者英文名称,必须与 `assets.json` 的 `author`、`assets/author_manifest.json` 的 `username` 完全一致。
- 仅允许小写字母、数字与连字符,不得以连字符开头或结尾,最长 39 字符。
- 作者目录内允许三类条目:
  - `asset_manifest.json`:该作者的包标识数组,例如 `["dsc-example-asset"]`,必需。
  - `README.md`:可选说明,面向人阅读,不参与校验。
  - 包目录:每个目录名就是一个包标识。
- 目录内出现其他文件按结构错误处理,因为作者目录只承载清单与包本体。

本合集的作者是 omds-chat 组织自身,作者目录为 `omds-chat`。当前已收录包 `dsc-humanize-assistant`:`assets/omds-chat/asset_manifest.json` 已登记该标识,根目录 `assets.json` 有对应索引条目,作者目录下已有该包的包目录与版本目录;新增或变更内容时,同一次提交内补上包目录、清单与索引。

## 包目录

`assets/<author>/<id>/`

- 目录名取包元数据 `asset.json` 的 `id`。规范允许包目录名任意,本合集把目录名固定为 `id`,这样索引、清单与目录三者可以互相对照。
- 包标识仅允许小写字母开头,只含小写字母、数字与连字符,长度 3 到 64。
- 包目录内必需 `versions.json`:

```json
{
  "latest": "1.0.0",
  "versions": ["1.0.0", "0.9.0"]
}
```

- `latest` 必须出现在 `versions` 内;`versions` 按版本号降序排列,不得重复。
- 同一 `id` 可以有多个版本,版本目录并存;内容变化递增版本号,不改写已发布版本的目录。

## 版本目录

`assets/<author>/<id>/<x.y.z>/`

版本目录就是一个完整的资产包,内容与格式由 [dsc-humanize-asset-template](https://github.com/omds-chat/dsc-humanize-asset-template) 的规范定义。本仓库的 `schemas/` 与 `specs/` 是该规范 1.1.0 的只读副本,校验脚本按它判定。

| 文件或目录 | 必需 | 说明 |
|:---:|:---:|:---:|
| `asset.json` | 是 | 包元数据与类型声明,字段见下表 |
| `persona/` | 按声明 | 人物设定,一个文件一项内容 |
| `labels/` | 按声明 | 分类标签集,一个文件一项内容 |
| `strategies/` | 按声明 | 策略规则,一个文件一项内容 |
| `injection/` | 按声明 | 注入文本,一个文件一项内容 |
| `examples/` | 按声明 | 对比示例,一个文件一项内容(格式 1.1.0 新增,1.0.0 包不得使用) |
| `README.md` | 否 | 面向人的说明,不属于内容 |

包的条目是封闭的:源码树的版本目录里只允许 `asset.json`、已声明的类型目录与可选的 `README.md`。源码包不放签名材料,不放暂存与缓存,也不放用户当前使用状态;源码树校验与构建读取默认严格,不接受源码包内的 `.sig` 侧车。发布时整站签名在 `dist/` 中为包内 `.json` 生成的 `.sig` 侧车不属于包内容,只有签名后的发布校验显式传入 `--allow-site-signature-sidecars` 时才忽略且不列入包层清单。

## 包层清单

`assets/<author>/<id>/manifest.json` 是包层清单,由 `scripts/build-collection.mjs` 在构建时生成到 `dist/`,源码树里不放:

- 默认覆盖包目录内除 `manifest.json` 与 `manifest.json.sig` 之外的全部文件,即 `versions.json` 与各版本目录下的包内文件;仅在签名后的发布校验显式传入 `--allow-site-signature-sidecars` 时,再排除合法整站签名侧车(目标文件存在且扩展名为 `.json`、`.html`、`.js`、`.css` 的 `<目标文件>.sig`)。条目登记相对包目录的 `path`(如 `0.1.2/asset.json`)、`sha512` 与 `bytes`。
- 不进版本目录:版本目录是一个完整资产包,条目封闭,放清单会触发包根条目校验,也让包内字节随分发方式变化。
- 消费方安装时按清单逐文件取件并比对 SHA-512,缺清单会以 `manifest-missing` 整包拒绝;签名 `manifest.json.sig` 由发布流程的整站签名产出,与其它 `.json` 同一条 `openssl cms` 命令。
- 清单内容变化时构建会删掉不再匹配的旧签名,不让失效签名留在产物里。

## 包元数据

`asset.json` 的必填字段:

| 字段 | 取值 | 说明 |
|:---:|:---:|:---:|
| `formatVersion` | 三段数字 | 格式版本,当前 1.1.0;主版本必须与 `specs/spec-version.json` 一致;1.0.0 包仍合法 |
| `id` | 包标识 | 必须与包目录名、`assets.json` 的 `id` 一致 |
| `name` | 非空文本 | 展示名 |
| `version` | 三段数字 | 必须与版本目录名一致 |
| `description` | 非空文本 | 一句话说明 |
| `author` | 非空文本 | 必须与作者目录名一致 |
| `license` | 非空文本,可选 | 建议写 SPDX 标识 |
| `types` | 至少一类 | 取值为 persona、labels、strategies、injection、examples,且与目录内容双向一致;1.0.0 包不得声明 examples |

字段是封闭的:出现本节之外的字段按格式错误整包拒绝。包内不声明默认人设、默认标签集或默认策略,默认属于用户侧选择。

## 内容项

每个类型目录下平铺 `.json` 文件,一个文件一项内容,文件名不承载语义。五类内容的字段、取值与判定口径见 [规范第七节](https://github.com/omds-chat/dsc-humanize-asset-template/blob/main/specs/asset-package-spec.md),本仓库只重复固定目录与索引相关的部分。

## 同一 id 的多个版本

- 版本目录并列存在,校验逐个进行,任一版本不合规即整包阻断。
- `assets.json` 的 `types` 必须与 `latest` 版本的 `types` 一致;老版本的类型集合可以与新版本不同,但索引只反映当前版本。
- 用户导入某一版本的包之后,包内内容与该版本逐字节一致;合集升级不改变用户已导入的内容。

## 目录示例

```text
assets/
  author_manifest.json
  omds-chat/
    asset_manifest.json
    dsc-example-asset/
      versions.json
      1.0.0/
        asset.json
        persona/
          steady.json
        labels/
          daily-chat.json
        strategies/
          daily.json
        injection/
          brief.json
```

上面的目录只说明形状,不是已收录的包;当前已收录包是 `dsc-humanize-assistant`,索引见根目录 `assets.json`,版本列表见该包目录的 `versions.json`。
