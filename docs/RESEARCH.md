# 同类项目调研（2026-12-31）

## 结论先行

围绕“把 Keil / 嵌入式链接器 `.map` 文件做成可视化分析”已经有若干开源项目，方向从桌面 GUI、命令行 HTML 报告到浏览器离线应用都有，说明需求真实存在。

但检索到的项目在文档中都把 **Keil** 指向 ARM MDK / `armlink`（`Code / RO-data / RW-data / ZI-data`、`Execution Region`、scatter `.sct`）。没有找到一个明确声明解析 **Keil C51 LX51** 输出并可视化其 `DATA / IDATA / BIT / XDATA / Overlay` 的 Web 项目。GitHub 仓库检索 `LX51 map`、`keil c51 map`、`C51 map viewer` 当时均无可定位的仓库结果。

因此本项目选择了一个更窄、也更具体的切口：**只做 LX51 的原生数据模型，并做成零后端、零依赖、可离线运行的 Web 工具**。

> 说明：这是基于公开 README、仓库描述与示例文件的调研，不是对所有代码分支的穷尽审计。“文档未声明支持 LX51”不等于任何情况下都完全无法解析，但足以说明该场景不是这些项目的主要设计目标。Star 数、更新时间会继续变化。

## 直接相关的项目

| 项目 | 形态与技术 | 已声明的能力 | 与 `YX.map` / LX51 的关系 |
| --- | --- | --- | --- |
| [worldpeaceful/KeilMapAnalyzer](https://github.com/worldpeaceful/KeilMapAnalyzer) | Python + PySide6，CLI 与 Windows GUI，MIT | 解析 `Code / RO-data / RW-data / ZI-data`，估算 Flash/RAM，读 `.sct`、`.uvprojx/.uvproj`，模块/符号排行、阈值报警、大数组与大函数提示 | README 明确写“支持 Keil ARMCC/ARMClang 常见 map 汇总格式”“当前主要面向 Keil ARMCC/ARMClang map”。没有 LX51 的 DATA/IDATA/BIT 或 Overlay 口径 |
| [PawankumarLohar/mapScope](https://github.com/PawankumarLohar/mapScope) | TypeScript，浏览器离线应用 | 内存布局、区域使用、section/symbol/module 排行、两次构建对比、CSV/JSON/Markdown 导出、阈值与 CI | 功能面与本项目最接近的 Web 参考。其支持表把 Keil 列为 “Keil MDK / Arm Compiler 5 and 6 → Arm Cortex-M”；8051 支持来自 IAR ILINK/XLINK 与 SDCC，不是 LX51 |
| [thesourcebuild/OpenMapFileViewer](https://github.com/thesourcebuild/OpenMapFileViewer) | Python 单文件 HTML 报告，可打包 exe | 解析 GCC/Clang、IAR、Keil 等；区域、分类、模块、section、符号统计，支持 linker script 与芯片配置导出 | 示例是 STM32F103RB 的 Keil `armlink` + `.sct`；报告生成思路可借鉴，但数据模型不是 LX51 |
| [ShizukuWhite/map-xray-visualizer](https://github.com/ShizukuWhite/map-xray-visualizer) | React 19 + Vite 8 + TypeScript；本地优先，也提供在线 Demo | Keil 5 `armlink` 与 ARM GCC 的 ROM/RAM 探索、搜索、排序、section/symbol 审计、导出；识别 `Removing ...` 未用 section | 明确解析 `Image Symbol Table`、`Memory Map of the image`、execution regions，属于 ARM 生态；没有声称支持 LX51 Overlay Map |
| [WKJay/keil_map_analyzer](https://github.com/WKJay/keil_map_analyzer) | 离线前端，直接打开 `index.html` | 解析 Total RO/RW/ROM、Execution Region、`Image component sizes`；Top N 排行、搜索、CSV 导出 | README 明确写“不做符号调用关系图分析”，字段也是 ARM 风格；可借鉴“离线单页 + 文件选择”的低门槛体验 |
| [Jeroen6/MapViewer](https://github.com/Jeroen6/MapViewer) | C++ 桌面工具，GPL-2.0 | 提升 Keil ARM MDK linker map 可读性 | 只测试 Keil ARM MDK 4.73，最后更新停在 2014 年，作者说明无继续开发计划。属于早期桌面参考 |

补充相邻参考：

- [Amomum/armlink_map_chartist](https://github.com/Amomum/armlink_map_chartist)：Rust，ARM `armlink` 解析与函数体积 profiling，MIT。
- [gabor-budai/GCCMapAnalyzer](https://github.com/gabor-budai/GCCMapAnalyzer)：单文件浏览器工具，面向 GNU ld，按 region/section/object/library/symbol 查看 Flash/RAM；说明“浏览器本地分析”在固件 map 领域已有接受度。
- [PromyLOPh/linkermapviz](https://github.com/PromyLOPh/linkermapviz)：较早期的 GNU ld 可视化，MIT；用于观察区域/归档贡献这一类图的演进。
- [rderr/gcc_map_view](https://github.com/rderr/gcc_map_view)：VS Code 扩展，把 GCC map 画成交互式内存图；说明编辑器集成是另一个可能方向，但与本项目“独立 Web 工作台”不同。

## 检索方法

在 GitHub 公开仓库搜索接口与搜索引擎中做了定向检索，主要关键词：

```text
Keil .map file viewer analyzer open source
keil map viewer
keil map analyzer
keil map parser
firmware map file viewer
linker map visualizer
8051 map file analysis
LX51 map
keil c51 map
C51 map viewer
```

对命中的强相关仓库继续读取 README，抽查“支持的格式 / Supported toolchains / 限制 / 功能列表 / 最新更新时间”。噪声结果（导航地图查看器、通用 D3 网络图、GCC-only 工具等）没有列入主表。

## 同质化功能与可借鉴之处

1. **总览卡片 + 排行几乎是标配**：Flash/RAM 占比、Top 模块、Top 符号、最大函数、最大数组。用户已经理解这套语言，本项目的总览仍保留，但口径换成 LX51 的 CODE/CONST/XDATA/DATA/IDATA/BIT。
2. **浏览器本地解析是被验证过的形态**：mapScope、MAP X-RAY、GCCMapAnalyzer 都强调文件不上传、直接打开或离线运行。本项目没有引入账户、后端、遥测或云端上传。
3. **对比构建与 CI 阈值是常见增量能力**：mapScope 明确支持比较两个构建、阈值失败；KeilMapAnalyzer 有 Flash/RAM 阈值。v1.0 先完成单文件深度可视化和结构化导出，`audit`/JSON 模型已为后续双 map 对比留下数据基础。
4. **GCC-only 工具通常更强调地址图与 region**：这证明真实地址比例图对固件工程师有价值；本项目把它用于 C: 与 X:，并对 I: 改用 256 字节格阵，因为 8051 内部 RAM 同时存在字节、位与外设寄存器语义。

## 现有工具没有覆盖好的 LX51 特性

| LX51 / YX.map 的真实结构 | 通用 ARM map 工具为何不匹配 | MapLens LX v1.0 的处理 |
| --- | --- | --- |
| `CPU MODE: 8051 MODE`，`MEMORY MODEL: LARGE` | ARM 工具围绕 Cortex-M 地址空间与 Flash/SRAM 分区 | 首页明确 target；C/I/X 三个物理空间独立建模 |
| DATA 与 IDATA 共用 I:，BIT 又覆盖在可位寻址字节中 | ARM 的 `RW-data / ZI-data` 是线性互斥区域 | 256 字节物理格阵；同时展示 “data=79 B + 3 bit” 与 “物理并集 80 B” |
| `?DT?MAIN`、`?XD?ADC`、`?BI?TK` 等段名 | ARM 输入段通常来自 C/C++ 编译产物 section 与 object | 解析 C51 段名前缀/后缀，反推函数、变量类型与模块 |
| `?STACK`、`REG BANK 0`、`_BIT_GROUP_`、`_XDATA_GROUP_` | 没有这些运行时/链接器伪段 | 识别为栈/工作寄存器/Overlay 保留区，不误归给普通源码模块 |
| `REMOVEUNUSED` 产生 `*DEL*` 段与 `*DEL*` 公开符号 | ARM `armlink` 的 `Removing ...` 与名称展开方式不同 | 单独回收账本，保留原始长度、类别、owner，并让删除符号反查已移除段 |
| `OVERLAY MAP` 的 `+-->` 调用边与 BIT_GROUP/XDATA_GROUP | ARM 调用图/内存图通常来自 ELF 或 `--callgraph`，格式不同 | 自研有向调用网络；15 个函数的 XDATA 区间映射到保留区真实地址 |
| XDATA 局部区可以在不同调用路径重叠 | Flash/RAM 可视化通常暗示“占用是互斥的” | 计算逻辑需求 59 B、保留 23 B、逐字节热度峰值 9 个区间、节省 36 B |
| Public Symbols 中 `*SFR*` 与 RAM 字节混排 | Cortex-M 外设寄存器是 memory-mapped，语义单位不同 | SFR 单独归入寄存器空间，不占内部 RAM 统计 |
| `SYMBOL TABLE` 的 BLOCK/LINE 嵌套记录 | armlink 调试段/符号格式与粒度不同 | 抽取顶层函数块到源码行的地址点，段详情可直接预览 |

## 产品定位

**MapLens LX = LX51 map 的“空间账本” + “Overlay 结构解释器”。**

与现有项目相比，本项目的差异不在“又多了一个上传 map 的网页”，而在三件事：

1. **格式垂直**：承认 LX51 与 ARM armlink 是两套数据模型，围绕 8051 的真实地址语义设计页面。
2. **每个结论可追溯**：总览数字由段表重算；段可点出所属模块、公开符号、源码行；删除符号与删除段双向关联。
3. **解释而非只画图**：不仅显示 149 B XDATA，还解释其中 23 B 是 Overlay 保留区；不仅列 15 个函数，还算出 59 B 逻辑需求如何被压缩到 23 B，并指出峰值复用位置。

## 后续可以做什么

- 用更多真实工程回归：不同 LX51 版本、BL51 兼容输出、SMALL/COMPACT/LARGE、代码分页、EDATA/HDATA、带警告/错误/未解析符号的 map。
- **双构建对比**：沿用本项目 parser 产出的 segment/symbol/overlay 模型，对齐函数名后显示新增、删除、增长、缩小及地址搬迁；进一步输出 `git diff` 友好的 Markdown 或 SARIF/CI gate。
- **团队规则与预算**：用户自定义 CODE/XDATA/内部 RAM 上限、最大函数、单模块增长阈值、禁止新增未使用函数等。
- **可选链接工程上下文**：读取 `.uvproj/.uvprojx`、`.lnp`、`.sct`/分散加载描述或自定义芯片 RAM 容量，解释实际目标上限而不只依赖 map 的 64 KiB 线性地址。
- **历史趋势**：本地保存多个 map 的摘要，不保存源码，即可画出迭代过程中的体积曲线。
- **更多导出**：HTML 单文件报告（内嵌模型，可分享给未安装工具的人）、SVG 地址图/调用图、CSV 符号与模块表。

这些扩展都应保持同一个原则：**解析与计算在本地完成，报告里的每个数字能回到 map 的某一段或某一行。**
