# MapLens LX

面向 **Keil C51 / LX51** 的本地优先 Web map 可视化分析台。把链接器输出的纯文本 `.map` 转换成一页可交互的固件空间画像：每个字节落在哪个地址、由哪个模块贡献、哪些函数共享 Overlay、哪些段被 `REMOVEUNUSED` 回收，都可以从总览一路追溯到段、公开符号和 map 内的源码行号记录。

项目以用户提供的 `YX.map`（`LX51 LINKER/LOCATER V4.66.100.0`，8051 / LARGE）为真实样例完成，当前版本为 **v1.0.0**。

## 立即运行

需要 Node.js 18 或更高版本，**不需要安装任何 npm 依赖**。

```powershell
cd "D:\OneDrive\work mc\personal_project\maplens-lx"
node server.mjs
```

浏览器打开 <http://127.0.0.1:4173>，页面会自动载入 `samples/YX.map`。

- 换端口：`node server.mjs 4180`，或设置环境变量 `PORT`。
- 也可以运行 `npm start`；测试命令是 `npm test`。
- 直接双击 `index.html` 也能使用“载入 map”分析本地文件；浏览器在 `file://` 下不允许自动 fetch 示例文件，所以完整体验建议使用上面的静态服务器。

## 已实现的能力

### 1. 内存总览

- 程序区 `CODE + CONST`、内部 RAM 的 `Program Size data`、`XDATA` 与已移除段四张核心指标卡。
- 统一按 8051 物理空间展示 `C: / I: / X:` 占用，明确区分“链接器逻辑计数”和“物理字节并集”。
- 自动校验链接结果、CPU 模式、Memory Model、编译器与构建时间。
- 模块程序体积 Top 排行，以及从 map 直接算出的三个洞察：最大代码热点、`REMOVEUNUSED` 回收量、Overlay 复用收益。

### 2. 地址地图

- `C:` 与 `X:` 的真实地址比例图：矩形宽度对应段长度，支持滚轮围绕指针缩放、拖动平移、双击放大、一键复位。
- `I:` 的 256 字节物理格阵：区分 DATA、IDATA、BIT 与空闲字节；BIT 覆盖在可位寻址字节上，粉点提示该字节含位变量。
- 段明细表支持搜索、按列排序、点击抽屉查看详情。
- 段详情包含：地址范围、长度、对齐、重定位、所属模块、编译器、关联公开符号、源码 LINE 地址点、Overlay 组。
- `REMOVED` 视图单独展示被链接器丢弃的段，并可评估死代码/未引用数据回收量。

### 3. 模块贡献

- 把段按 C51 命名约定归回 `.obj`、`.LIB`，系统运行时与 Overlay 保留区单列为系统贡献单元。
- 可在“程序体积 / RAM / 已移除”三种口径之间切换排行。
- 模块抽屉展示 CODE、CONST、XDATA、DATA、IDATA、BIT 构成，以及该模块全部已分配段和已移除段。

### 4. 符号索引

- 解析 `PUBLIC SYMBOLS`：函数、全局变量、常量、SFR、`*DEL*` 公开符号。
- 可按代码与常量、数据变量、外设寄存器、已移除等口径筛选，并搜索名称、地址或模块。
- 点击符号自动定位到包含它的内存段；`.map` 中的 `*DEL*` 符号会反向关联到已移除段并显示正确归属。

### 5. 调用与覆盖

- **调用网络**：由 `OVERLAY MAP` 的 `+-->` 记录构建有向调用图；默认突出显示根、Hub 与 XDATA Overlay 消费者，点击节点高亮上下游并显示每个被调函数的 Overlay 标记；支持搜索、平移、缩放、复位。
- **Overlay 复用**：把 `_XDATA_GROUP_` 保留区展开为函数覆盖区间、逐字节覆盖热度和峰值共享函数。
- 示例中可看到：15 个函数的 XDATA 局部区逻辑需求合计 59 B，而链接器只保留 23 B，按调用路径复用节省 36 B（61%）；峰值字节 `X:0x0069` 同时落在 9 个函数区间中。

### 6. 导出

- **Markdown 分析报告**：体积摘要、类别表、模块表、自动洞察、已移除段、Overlay 函数表、校验结果。
- **JSON 解析模型**：完整结构化数据，`Map/Set` 转为带 `__type` 的条目数组，方便二次开发或接入 CI。
- **CSV 段地址表**：UTF-8 BOM + CRLF，包含 `ALLOCATED / GAP / REMOVED` 记录，可直接用 Excel 打开。

## 示例构建的分析结果

`YX.map` 共 4,946 行、253,319 字节。原型解析并交叉验证出：

| 指标 | 结果 | 口径 |
| --- | ---: | --- |
| CODE | 9,701 B | 68 个有效段 |
| CONST | 443 B | 7 个有效段 |
| 程序存储合计 | 10,144 B | CODE + CONST，占 64 KiB 的 15.48% |
| DATA | 36 B | 含 8 B REG BANK 0 |
| IDATA | 42 B | 含 1 B `?STACK` |
| BIT | 11 bit | 7 个位段，另含 `_BIT_GROUP_` |
| Program Size data | 79 B + 3 bit | DATA 36 + IDATA 42 + BIT 1 B + 3 bit |
| 内部 RAM 物理占用 | 80 B / 256 B | I:0x0000–0x004F 的字节并集 |
| XDATA | 149 B | 12 段，其中 Overlay 保留区 23 B |
| 已移除 | 1,189 B / 29 段 | CODE 1,175 B + XDATA 14 B |
| 公开符号 | 403 个 | 199 个 SFR、25 个已移除、其余为活动符号/NUMBER |
| Overlay 调用网络 | 65 个节点 / 65 条边 | 64 个根行 + 1 个仅作为被调目标出现的节点 |
| Overlay XDATA 复用 | 需求 59 B → 保留 23 B | 15 个函数，峰值 9 个区间，节省 36 B |

### 为什么内部 RAM 同时出现 79.3 B 和 80 B？

二者回答的问题不同：

1. `Program Size: data=79.3` 是 LX51 的逻辑计数：`DATA 36 B + IDATA 42 B = 78 B`，再加 `BIT 11 bit = 1 B + 3 bit`，得到 `79 B + 3 bit`。
2. 物理上，DATA、IDATA、BIT 共用内部地址 `I:`。位段落在 0x20、0x21 两个字节中，DATA 继续使用 0x22–0x25，IDATA 使用 0x26–0x4F。按字节去重后，实际被触及的地址是连续的 0x00–0x4F，共 **80 B**。

页面在格阵旁同时展示两种口径，避免把位计数误当成额外字节，也避免把 DATA 与 IDATA 当成两块互不相干的 RAM。

## 解析范围与口径

`assets/parser.js` 是零依赖的纯 JavaScript 模块，浏览器与 Node.js 均可使用。当前针对 LX51 的以下段落：

| LX51 段落 | 结构化结果 |
| --- | --- |
| 首页头 / `INVOKED BY` | 工具版本、构建时间、原始命令行、链接选项（如 `REMOVEUNUSED`） |
| `CPU MODE` / `MEMORY MODEL` | 目标 CPU 与存储模型 |
| `INPUT MODULES INCLUDED` | 对象/库文件、模块 ID、编译器与版本 |
| `ACTIVE MEMORY CLASSES` | CODE、CONST、XDATA、DATA、IDATA、BIT 的区间与用量 |
| `MEMORY MAP` | 段的起止地址、位地址、长度、对齐、重定位、类别、名称 |
| `REMOVED SEGMENTS` | `*DEL*` 段的原始长度字段、类别与归属 |
| `OVERLAY MAP` | 函数/模块调用边、BIT_GROUP、XDATA_GROUP 起止范围 |
| `PUBLIC SYMBOLS` | VALUE、CLASS、TYPE、符号名、`*SFR*` / `*DEL*` 标记 |
| `SYMBOL TABLE` | 顶层 CODE BLOCK 与 LINE 记录，用于源码行映射 |
| `Program Size` / `RUN COMPLETE` | 权威汇总与警告/错误数 |

计算规则：

- BIT 地址按 `字节地址 × 8 + bit` 展平；BIT 长度字段如 `000000H.4` 表示 4 bit。
- `Program Size` 的 `data` 由 DATA、IDATA、BIT 共同组成，内部用总 bit 数比较，避免小数位歧义。
- 模块归属优先使用 C51 段名约定：`?PR?function?MOD`、`?CO?MOD`、`?XD`MOD`、`?DT?MOD`、`?ID?MOD`、`?BI?MOD` 等。`?C?*`、`?STACK`、启动段归为运行时；`_XDATA_GROUP_` / `_BIT_GROUP_` 归为 Overlay 保留区。
- 所有汇总都从有效段重新计算，`audit` 中保存计算值与 `Program Size` / `Active Memory Classes` 的对照。

## 项目结构

```text
maplens-lx/
├─ index.html                 页面骨架与内联 SVG 图标
├─ assets/
│  ├─ styles.css             视觉系统、五类视图、抽屉与响应式布局
│  ├─ parser.js              LX51 map 解析器（UMD，可独立复用）
│  └─ app.js                 状态、视图渲染、图表、交互与导出
├─ samples/
│  └─ YX.map                 用户提供的 LX51 样例
├─ tests/
│  └─ parser.test.cjs         11 组解析/口径/回归测试
├─ docs/
│  └─ RESEARCH.md             同类项目调研与产品空位
├─ server.mjs                 零依赖本地静态服务器
├─ package.json
└─ README.md
```

## 开发与验证

```powershell
# 在项目根目录 maplens-lx
node --test tests/*.test.cjs
node server.mjs
```

测试覆盖：

- 真实 `YX.map` 的版本、命令行续行、模块列表与链接状态；
- Program Size 与段表重算的 10 项一致性；
- 103 条 memory-map 记录（101 个有效段 + 2 个 GAP）；
- I: 空间 DATA / IDATA / BIT 字节并集与位掩码（0x20 → `0xFF`，0x21 → `0x07`）；
- 模块贡献守恒、`REMOVEUNUSED` 回收量；
- Overlay 图节点/边、XDATA 需求与峰值复用；
- 活动与已移除符号归属、SFR 地址、源码行记录；
- 一个含 CRLF、警告、自环调用且无 XDATA 覆盖的最小 LX51 变体；
- 非 LX51 输入的错误提示。

## 已知边界

- v1.0 专注 **Keil LX51**。ARM `armlink`、GCC `ld`、IAR `XLINK/ILINK` 的语法不同，会得到“不支持的格式”提示；不要把本解析器直接用于这些输出。
- 真实回归样例目前只有一份 LX51 V4.66.100.0 / C51 V9.60.7.0 的 LARGE 模型工程。解析器已对内联的紧凑变体做容错测试，但更多 LX51 版本、UBIG/EXTENDED 指令或 EDATA/HDATA 等扩展仍需真实文件回归。
- 模块归属是基于段名与输入模块表推断；运行时、启动与 Overlay 是合并的系统贡献单元，而非独立 `.obj`。
- 源码行来自 map 的 `LINE` 记录，只含“机器指令地址点 → 源文件行号”，不读取源码，也不能恢复被优化掉的变量或完整调试信息。
- 给出的体积是链接时静态映像统计，不代表运行时最高栈深、动态内存、堆使用或 CPU 负载。

## 设计取向

现有工具大多围绕 ARM 的 `RO/RW/ZI`、Flash/RAM 区域与 `Execution Region` 展开。LX51 工程师每天面对的却是 DATA/IDATA/BIT 的字节重叠、`REMOVEUNUSED` 的 `*DEL*` 段、Overlay 调用树和 `_XDATA_GROUP_` 共享区。MapLens LX 把这些 C51 特有概念放在主路径上，并坚持本地处理：选中的 map 文件只通过浏览器 `FileReader` 进入内存。

调研过程与链接见 [docs/RESEARCH.md](docs/RESEARCH.md)。
