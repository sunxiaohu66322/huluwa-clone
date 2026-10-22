# UPSTREAM_COMPARISON.md — H 驱动 与 WMPFDebugger 静态比对

**版本**：1.0
**生成时间**：2026-10-22 13:05 (+08:00)
**方法**：文件级读取 + 字段级比对 + 哈希。**未编译、未运行上游代码；未修改 H 任何文件。**
**级别约定**：`[事实]` 直接读到 / `[推断]` 由证据推理 / `[未知]` 证据不足。

---

## 1. 结论摘要

| 结论 | 级别 | 依据 |
|:--|:--|:--|
| H 的驱动与 WMPFDebugger **属同一实现家族**（同源或直接分叉） | **`[事实]`（强证据）** | 见 §3 五项独立一致性，其中 `parseConfig()` 兜底值与地址表字段值完全一致 |
| H **不是**逐字节等同的当前上游版本 | **`[事实]`** | `hook.js` 4441 B vs 上游 7793 B；上游多 `CastToJsonHookOffset`、`MiniAppConfigStructOffsets` 分支 |
| H 的 `hook.js` 是**加固过的分叉**（非简化残缺版） | `[事实]` | 新增 `INVALID_PTRS` 野指针保护、`KNOWN_SCENES` 白名单、`__scenePatched` 一次性锁、逐级解引用 `rd()` |
| H 的地址表是上游表的**子集** | `[事实]` | 本地 50 张（11581–25510），上游 53 张（11581–25715），本地缺 25558 / 25710 / 25715 |
| 上游代码采用 GPLv2；`src/third-party` 含腾讯版权代码 | `[事实]` | README L159–L174 |
| H 与上游的具体分叉时点（哪个 commit） | **`[未知]`** | 需上游历史比对；本轮 GitHub API 触发限流（403），未能取 commit sha |
| 9421 在 H 中的实际角色 | **`[未知]`** | 上游语义与实际连接方不一致，见 §5 |

---

## 2. 上游来源锁定情况

| 项 | 值 |
|:--|:--|
| 仓库 | `https://github.com/evi0s/WMPFDebugger` |
| 抓取分支 | `main`（raw.githubusercontent.com） |
| 抓取时间 | 2026-10-22 13:01–13:04 (+08:00) |
| commit sha | **`[未知]`** —— GitHub API 返回 `403 rate limit exceeded` |
| 抓取物哈希 | 见 `research\evidence\hashes.md` |

```
README.md            6,867 B  SHA256 45FCA215…E53F
index.ts            10,324 B  SHA256 246F0CAD…1D0C
win32.ts             1,984 B  SHA256 D7A6EA0E…EB9F
hook.upstream.js     7,793 B  SHA256 F29CE726…2B3D
ADAPTATION.md        5,570 B  SHA256 E487C070…31FF
addresses.25459.json   155 B  SHA256 8DEA64D6…02B4
addresses.25510.json   155 B  SHA256 49F111B8…B63C
```

> 因为拿不到 commit sha，**"当前上游"指 2026-10-22 抓取时的 main 分支内容**。后续引用一律以此为准，不声称是某个具体版本号。

---

## 3. 五项独立一致性（同源强证据）`[事实]`

### 3.1 地址表字段值完全相同（25459）

| 字段 | 本地 `%APPDATA%\huluwa\driver-runtime\frida\config\addresses.25459.json` | 上游 `frida/config/win32/addresses.25459.json` | 结果 |
|:--|:--|:--|:--|
| `Version` | 25459 | 25459 | 相同 |
| `LoadStartHookOffset` | `0x2cdb2e0` | `0x2cdb2e0` | 相同 |
| `CDPFilterHookOffset` | `0x396b070` | `0x396b070` | 相同 |
| `SceneOffsets` | `[64,1536,8,1472,16,456]` | `[64,1536,8,1472,16,456]` | 相同 |

**字节哈希不同**（本地 `6F253D2A…BBF3` / 上游 `8DEA64D6…02B4`），但**解析后字段值逐一相同** → 差异仅为空白/换行/键序等格式，非内容。
同理 25510 表亦一致（同为 `0x2ce4640` / `0x3974ff0` / `[64,1536,8,1472,16,456]`）。

### 3.2 `parseConfig()` 兜底值完全相同

本地 `frida\hook.js`：

```js
const parseConfig = () => {
    const raw = `@@CONFIG@@`;
    if (raw.includes("@@")) return { Version: 18955, LoadStartHookOffset: "0x25B52C0", CDPFilterHookOffset: "0x30248B0", SceneOffsets: [1408, 1344, 488] };
    return JSON.parse(raw);
};
```

上游 `frida/hook.js` 中同一函数、同一兜底三元组（`18955` / `0x25B52C0` / `0x30248B0` / `[1408,1344,488]`）。
**这个兜底值几乎不可能独立巧合出现** —— 这是最强的同源指纹。

### 3.3 `@@CONFIG@@` 注入机制相同

| 侧 | 行为 |
|:--|:--|
| 上游 `index.ts` L272 | `session.createScript(scriptContent.replace("@@CONFIG@@", configContent))` |
| 本地 `hook.js` `parseConfig()` | 读 `@@CONFIG@@`，未替换则回落兜底 |

### 3.4 配置字段名与语义相同

`Version` / `LoadStartHookOffset` / `CDPFilterHookOffset` / `SceneOffsets` —— 四个字段名与用途完全对应。
模块选择条件亦相同：`config.Version >= 13331 ? "flue.dll" : "WeChatAppEx.exe"`。

### 3.5 端口与产物形态相同

| 端口 | 上游语义（README / index.ts） | 本地实测 |
|:--|:--|:--|
| 9421 | `debugServer`，等待 miniapp 连接（L42–L46） | 由 node(59828) 监听，客户端为 `proxy-service(22052)` |
| 62000 | `proxyServer`（CDP 代理，L124–L130） | 由 node(59828) 监听，当前无客户端 |
| 9422 | 上游**无**此端口 | 本地额外提供 HTTP 控制面（`/drive/*`、`/collect/*`）→ **H 自行扩展** |

---

## 4. 差异清单（H 相对上游做了什么）`[事实]`

### 4.1 `hook.js` 结构差异

| 特性 | 上游 | 本地 H | 判断 |
|:--|:--:|:--:|:--|
| `KNOWN_SCENES`（14 个白名单：1000,1005,1007,1008,1027,1035,1053,1074,1145,1178,1256,1260,1302,1308） | ✗ | ✔ | H 扩展 |
| 内联 `sceneNumberArray`（12 个：1005…1178，无 1000/1256/1260/1302/1308） | ✔ | ✗ | H 改为常量表 |
| `INVALID_PTRS` + `isBadPtr()`（野指针判定：0x0 / 0xaaaa… / 0xcccc… 等 7 个特征值） | ✗ | ✔ | **H 加固** |
| `rd()` 逐级解引用 + 任一级失效即放弃 | ✗ | ✔ | **H 加固** |
| `__scenePatched` 一次性锁 + 写后回读校验 | ✗ | ✔ | **H 加固** |
| `CastToJsonHookOffset` 分支 | ✔ | ✗ | 上游较新特性，H 未跟进 |
| `MiniAppConfigStructOffsets`（新结构体偏移） | ✔ | ✗ | 上游较新特性，H 未跟进 |
| `remoteDebugModePtr.writeInt(1)` | ✔（新分支里） | ✗ | H 仅写场景号，未写 debug mode |

**含义**：H 的 `hook.js` 建立在**较早的上游版本**上，并**自行加了稳定性保护**（注释明确提到 "issue #149 同款问题：写到野指针导致小程序闪退"）。所以 H 版在"不崩溃"这点上可能优于当前上游，但在"支持新结构/新版本"上落后。

### 4.2 地址表范围差异

| | 本地 H | 上游 |
|:--|:--|:--|
| 表数量 | **50** | **53** |
| 版本范围 | 11581 – **25510** | 11581 – **25715** |
| 仅上游有 | — | **25558、25710、25715** |
| 25459（本机实际） | ✔ | ✔ |

**直接后果**：本机 WMPF=25459，两边都覆盖 → 当前可用。
**风险**：若微信把组件升到 25558 / 25710 / 25715，H 会因缺表而失败；**上游已有这三张表**。`[推断]`

### 4.3 9422 与 `/collect/*` 是 H 独有

上游只有调试能力（9421 + 62000），**没有** HTTP 控制面、没有采集脚本、没有数据落盘。H 在此之上自建：

```
/drive/status /drive/cdp /drive/contexts /drive/eval /drive/nav /drive/netcap   （6 个控制口）
/collect/keyword /collect/product /collect/shop /collect/shops/batch /collect/shop/deep
/collect/peers /collect/evaluations /collect/feed /collect/link/done /collect/shop/probe 等（19 个采集口）
/shops/list|add|import|remove|clear
```

→ **"撤掉 H 的桥"= 需要自建这一层**，而上游只提供底座（CDP 通道）。这是本项目的真实工作量所在。

---

## 5. 9421 角色差异 —— 未解决的关键未知 `[未知]`

### 上游语义（`index.ts` L41–L46, L290–L295 `[事实]`）

```ts
const debugServer = (options, logger) => {
  const wss = new WebSocketServer({ port: options.debugPort });
  logger.info(`[server] debug server waiting for miniapp to connect...`);
  ...
};
const main = async () => {
  const debugWss = debugServer(...);   // 先起 9421（等 miniapp）
  const proxyWss = proxyServer(...);   // 再起 62000（等 CDP 客户端）
  const fridaSession = await fridaServer(...);  // 然后主动 attach
};
```

**上游的注入是主动的**：`fridaServer()` 自己 `findWmpfProcess()` → `localDevice.attach(pid)`，**不需要任何人先连 9421**。

### 本机实际 `[事实]`

- 9421 的已建立连接方是 **`proxy-service.exe`(22052)**；
- H 的驱动在无该连接时 `attached=0`、`refused=0`、`lastError="[frida] error in find wmpf version"`。

### 两个竞争假设

| 假设 | 内容 | 支持 | 反对 |
|:--|:--|:--|:--|
| **H1（本文倾向）** | `refused=0` 是因为**根本没走到 attach**：`findWmpfProcess()` 在版本解析阶段抛错（`error in find wmpf version`），日志已明示。9421 上 proxy-service 的连接与注入触发**无因果关系**，只是巧合同时存在。 | `lastError` 字面即为上游 `win32.ts` L47 的抛错文案；且上游流程中 attach 不依赖 9421 | 无法解释"为什么加了双边清零+顺序就好了"——但该现象可由 WMPF 组件加载路径变化解释（见 H2'） |
| **H2** | H 改成了"等 9421 有客户端连入后才 attach" | 现场连接方存在 | 上游代码无此逻辑；H 的 `index.jsc` 为字节码，未反编译验证（本轮不做） |

**H1 的补充解释（H2'）**：`win32.ts` L36–L48 的版本来源是父进程 `--flue-runtime-dir` 参数，回落 `parameters.path`，再取路径中**最后一个数字**。
- 成功时路径 = `RadiumWMPF\25459\extracted\runtime\WeChatAppEx.exe` → 取到 **25459** → 表存在 → attach 成功。
- 失败时现场日志的路径样本 = `...\Radium组件\WeChatAppEx.exe` → 路径里**没有版本数字** → 版本=0 → 抛 `error in find wmpf version` → **未 attach**。
- 所以"双边清零 + 顺序"的真实作用是：**让微信加载已安装的 25459 组件（有表），而不是走到不含版本号或超表的路径分支**。`[推断]`（机制与两侧代码一致，但"为什么清理能改变加载分支"这最后一环未直接观测）

### 明确推翻的旧结论

> 旧结论（本会话早前）：**"缺的不是怎么注入，是谁有权让 driver 开始注入；refused=0 = 在等外部握手触发。"**

**该结论不成立，现予撤回。** 正确解释：`refused=0` + `lastError="error in find wmpf version"` = **在 `findWmpfProcess()` 阶段就抛错退出，从未尝试 attach**。上游 `index.ts` 的 attach 是主动的，不存在"等握手"这一步。`[事实]`

`0xC000010A` 亦应重新归类：微软文档定义为 `STATUS_PROCESS_IS_TERMINATING`（进程正在退出），**不能作为"目标有 PPL/ACL 保护"的证据**；更可能是 attach 目标进程已进入退出路径或 PID 已更换。`[事实]`（文档定义）+ `[推断]`（本机成因未复测）

---

## 6. 许可证与权属 `[事实]`

| 项 | 内容 |
|:--|:--|
| 主仓库许可 | **GPLv2**（README L159–L163） |
| 分发义务 | 修改/分发衍生版本须履行 GPLv2 义务：保留版权与许可声明、提供相应源码 |
| 署名请求 | README L163 明确请求：基于/衍生者须明确致谢 WMPFDebugger 及其贡献者（超出 GPLv2 要求的自愿请求） |
| 第三方代码 | `src/third-party` 中代码**提取自 wechatdevtools，版权归腾讯**（README L174） |
| 结论 | **"仓库标了 GPL"≠"第三方腾讯代码问题已解决"**。若仅内部自用、不对外分发，GPL 的源码提供义务不触发；但腾讯代码的权属问题与许可无关，需另行判断。`[推断]`（法律判断不属于工程结论，交付前应由法务/熟悉许可证的人审阅） |

---

## 7. 对本项目的直接含义

1. **底座是现成的**：25459 有表、hook 逻辑清楚、`@@CONFIG@@` 注入机制简单 → 自建"注入 + CDP 通道"的工程量**远小于**早前估计。`[推断]`
2. **真正要自建的是上层**：`/collect/*`（19 个采集动作）、字段标准化、落盘、去重 —— 上游一件都没有。`[事实]`
3. **要撤掉 H，缺口不在注入，在"采集业务逻辑"**。这与本文档配套的 `CHANNEL_EVALUATION.md` 结论一致。
4. **hook 稳定性**：H 的野指针保护值得保留思路（等场景号前先验指针 / 写后回读），自建时应实现同等保护，否则切页时易崩。`[事实]`（H 注释自述 issue #149）+ `[推断]`（自建未验证）
