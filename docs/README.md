# 文档索引

本文件是本仓库全部文档的入口。每份文档的职责、内容与适用场景见主表;文档之间的优先级与维护约定见后文。文档只写机制与约定,不写进度、时间计划与时间戳。

## 一、主表

| 文档 | 职责一句话 | 主要内容 | 什么时候需要读 | 主要读者（Agent、用户、贡献者、维护者） |
|:---:|:---:|:---:|:---:|:---:|
| [README.md](../README.md) | 面向使用者的中文总览 | 定位、与其它仓库的关系、证书与信任锚、索引文件、收录条件、标签与错误码、目录结构、本地命令、联调地址 | 第一次接触本合集,或需要运行校验与构建命令时 | 用户、贡献者 |
| [README.en-US.md](../README.en-US.md) | 中文总览的英文版本 | 与中文 README 对应的英文说明 | 读者不使用中文,或需要引用英文口径时 | 用户、贡献者 |
| [assets/README.md](../assets/README.md) | 包目录与版本目录的结构规范 | 作者目录、包目录、版本目录的字段与命名,包层清单位置与覆盖,包元数据必填字段,同一 id 多版本的口径 | 新增作者、包或版本目录,核对目录结构与清单字段时 | 维护者、贡献者、Agent |
| [docs/design/collection-and-trust.md](design/collection-and-trust.md) | 收录模式与信任锚的设计说明 | 职责边界、三层收录模式、包层清单在哪一层、校验阶段与失败语义、两级证书链与锚点、整站签名与包层清单各防什么、与插件生态和社区合集的分工、未定稿事项 | 判断某个失败该阻断还是警告,或改动校验、签名与证书边界时 | 维护者、Agent |
| [docs/design/pages-artifacts.md](design/pages-artifacts.md) | Pages 环境文件结构与分支结构 | 站点文件的三个来源、部署后的站点树、入口地址与版本化路径、本仓只有 main 一条分支与组织规范的对应、整站签名与发布接入及验证边界 | 核对部署出去的站点长什么样,或改动构建产物集合与发布流程时 | 维护者、Agent |
| [docs/design/pages-publishing.md](design/pages-publishing.md) | Pages 整站签名与发布的实现说明 | 签名脚本、验签脚本、签名覆盖面与产物形状、所需 secrets、发布方动作、本地无敏感材料验证与失败语义 | 改动签名、验签或 Pages 发布流程,或首次配置发布密钥时 | 维护者、Agent |
| [specs/README.md](../specs/README.md) | 规范区的用途与更新约定 | 只读副本的来源、锁定方式、更新步骤、与 `meta.json` 的对应关系 | 升级资产包格式版本,或核对 Schema 来源时 | 维护者、Agent |
| [docs/README.md](README.md) | 本仓库文档的索引入口 | 主表、冲突优先级、文档分层、维护约定 | 查找文档,或新增、删除、改写文档时 | 用户、贡献者、维护者、Agent |

索引范围是当前分支的源码文档。`dist/` 是构建副本,`temp/` 是本地临时目录,两者都不列入本索引。

## 二、冲突时以谁为准

文档描述约定,脚本产生事实。两者不一致时按下列顺序判定,并把偏差当作文档缺陷在当轮修掉:

| 顺序 | 依据 | 覆盖范围 | 冲突时的处理 |
|:---:|:---:|:---:|:---:|
| 1 | 校验与构建脚本的实际行为 | [自洽性校验](../scripts/lib/collection-verify.mjs)、[资产包校验](../scripts/lib/asset-package.mjs)、[构建](../scripts/build-collection.mjs) 的退出码、错误码与产物 | 脚本行为是发布结果的唯一事实基准;文档与脚本不符时改文档,不以文档描述放行产物 |
| 2 | 结构规范 | [包目录规范](../assets/README.md) 与 [规范区](../specs/README.md) | 规范细化脚本约定;与脚本冲突时以脚本为准,并同轮修改规范 |
| 3 | [README.md](../README.md) 与 [README.en-US.md](../README.en-US.md) | 面向使用者的概览与命令入口 | 与规范冲突时以规范为准;README 不承载可执行判据 |
| 4 | [收录模式与信任锚](design/collection-and-trust.md) | 失败语义、信任边界与取舍理由 | 解释「为什么」,不作判据;与前三者冲突时修正设计文档,不用它裁决实现 |
| 5 | 本索引 | 文档职责与查阅路径 | 只回答「读哪份」,不定义任何校验规则 |

错误码与级别以校验结果里的 `problems[].code` 与 `level` 为准。证书是否有效以实际链校验结果为准,文档不构成信任判据。

## 三、文档分层

| 分层 | 文档 | 面向 | 写作边界 |
|:---:|:---:|:---:|:---:|
| 对外文档 | [README.md](../README.md)、[README.en-US.md](../README.en-US.md) | 使用者、外部贡献者 | 说明定位、收录条件、标签规则、信任链概览与命令入口;不展开实现细节与设计取舍 |
| 维护者文档 | [assets/README.md](../assets/README.md)、[收录模式与信任锚](design/collection-and-trust.md)、[Pages 环境文件结构与分支结构](design/pages-artifacts.md)、[Pages 整站签名与发布](design/pages-publishing.md)、[规范区](../specs/README.md)、[docs/README.md](README.md) | 组织维护者、接手者 | 写结构规范、失败语义、信任边界与理由;机制变更时与脚本同轮更新 |
| Agent 执行文档 | 各脚本顶部的用法注释与 `--help` 输出 | 执行校验与构建的 Agent | 只写可执行动作、输入输出与判据;不重复设计理由,判断依据仍回到第 1、2 层 |

## 四、维护约定

- 新增、删除、重命名或移动文档时,同一提交内更新本索引主表与相关链接;文档归档或拆分后不得留下失效入口。
- 机制变更当轮更新对应文档:

| 变更内容 | 当轮要同步的文档 |
|:---:|:---:|
| 校验规则、错误码或错误级别 | [README.md](../README.md) 的错误码说明、[收录模式与信任锚](design/collection-and-trust.md) 第三节 |
| 目录、版本或清单字段 | [assets/README.md](../assets/README.md)、[README.md](../README.md) 的索引说明 |
| 构建产物集合或签名覆盖 | [收录模式与信任锚](design/collection-and-trust.md) 第五节、[Pages 环境文件结构与分支结构](design/pages-artifacts.md) 第一、二节、[Pages 整站签名与发布](design/pages-publishing.md) 第三、五节、[README.md](../README.md) 的构建说明 |
| 规范版本或 Schema 路径 | [specs/README.md](../specs/README.md)、[meta.json](../meta.json)、[README.md](../README.md) 的格式版本说明 |
| 发布形态、站点结构或分支情况 | [Pages 环境文件结构与分支结构](design/pages-artifacts.md)、[Pages 整站签名与发布](design/pages-publishing.md)、本索引主表 |
| 文档新增或删除 | 本索引主表与分层表 |

- 错误码以校验脚本返回的 `code` 为准,新增、改名或调整级别时同步上表列出的文档。
- 文档不写时间戳、开发进度与时间计划;`docs/design/` 的结构保持稳定,新文档放入与其读者和职责相符的目录。
- 本索引只列文档、职责与查阅路径,不复述文档正文。
