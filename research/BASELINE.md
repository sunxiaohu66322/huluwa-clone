# BASELINE.md — 微上微 / 微信小程序采集 基线文档

**版本**：1.0
**生成时间**：2026-10-22 13:05 (+08:00)
**性质**：只读取证 + 实测基线。本轮**未修改微信运行时、未改写注入程序、未改动 H 任何文件**。
**证据约定**：每条结论标注 `[事实]`（本机实测或可复读文件）/ `[推断]`（由证据推理，未直接验证）/ `[未知]`（当前证据不足）。

---

## 1. 环境快照 `[事实]`

| 项 | 值 | 取证方式 |
|:--|:--|:--|
| OS | Windows 10 IoT 企业版 LTSC，build 19044 | `Win32_OperatingSystem` |
| 运行账户 | `Administrator` | `$env:USERNAME` |
| 微信客户端 | **4.1.12.55** | 注册表 Uninstall 项 `DisplayName=微信` |
| **WMPF 组件（实际运行）** | **25459** | `%APPDATA%\Tencent\xwechat\XPlugin\Plugins\RadiumWMPF\25459\extracted\runtime\WeChatAppEx.exe` 实存 |
| WMPF 更新补丁目录（**未生效**） | `update\patch\4.1.15.56\plugin_info.ini` → `RadiumWMPF = 25799` | 文件实读 |
| WeChatAppEx 进程数（采样时） | 23 | `Get-Process WeChatAppEx` |
| 驱动运行时目录 | `%APPDATA%\huluwa\driver-runtime`（= `F:\Users\Administrator\AppData\Roaming\huluwa\driver-runtime`） | 实路径 |
| 驱动 node | `v24.14.0`（同目录 `node.exe`，91,380,224 B） | `node.exe --version` |
| frida (npm) | `17.3.2` | `node_modules\frida\package.json` |
| 驱动进程 PID | 59828（父进程 54016 = `葫芦娃-微店截流.exe`） | `Get-NetTCPConnection` + `Win32_Process` |
| 微上微后端 | `server.js` PID 52252，监听 18802 | `/api/status` 实测 |

> **重要纠正（此前判断有误）**：早前把 `update\patch\4.1.15.56\plugin_info.ini` 里的 `25799` 当成了"当前 WMPF 版本"，据此得出"版本超表、必然失败"。**实际运行的是 `RadiumWMPF\25459`**，而 25459 的地址表存在。`[事实]`

---

## 2. 当前可复现状态 `[事实]`

### 2.1 注入

```
GET http://127.0.0.1:9422/drive/status
  connected      : true
  everConnected  : true
  inject.wechatFound : true
  inject.attached    : 1
  inject.refused     : 0
  inject.lastError   : ""
  execContexts       : 5   （origin 全部 https://servicewechat.com）
```

### 2.2 端口角色（实测连接方）

| 端口 | 监听者 | 已建立连接方 | 角色 |
|:--|:--|:--|:--|
| 9421 | node(59828) | **proxy-service(22052)** | 上游语义 = 小程序调试 WS 服务；本机实际由 H 的代理服务接入 `[事实]`（含义见 §6 未知项） |
| 9422 | node(59828) | **node(52252)** = 微上微 `server.js` | 驱动 HTTP 控制面，`/drive/*` + `/collect/*` |
| 62000 | node(59828) | 无 | CDP 代理端口（上游语义：`devtools://devtools/bundled/inspector.html?ws=127.0.0.1:62000`） |
| 18802 | node(52252) | — | 微上微 HTTP API（`/api/products`、`/api/collect/*`） |

### 2.3 采集实测（6 次，全部经 9422 `/collect/keyword`）

| 关键词 | 页数 | 耗时 | 件数 |
|:--|--:|--:|--:|
| 落地灯 | 1 | 9.2 s | 20 |
| 台灯 | 1 | 7.2 s | 20 |
| 落地灯 | 2 | 10.1 s | 30 |
| 氛围灯 | 2 | 9.9 s | 30 |
| 护眼台灯 | 1 | 5.9 s | 10 |
| 落地灯（自愈后复测） | 1 | 7.6 s | 20 |

**微上微侧同样成功**：`POST http://127.0.0.1:18802/api/collect/keyword`，body `{"kw":"落地灯","maxPages":1,"delayMs":500}` → 7.0 s、20 件、`ok:true`。
**商品库**：`/api/products` → `total=242`（去重生效，非重复灌入）。`[事实]`

---

## 3. 复现步骤（当前唯一已知可复现路径）`[事实]`

```
① 关闭微信小程序宿主（WeChatAppEx 全杀）与 H（含 proxy-service、driver node）  ← 双边清零
② 先启动 H 主程序：D:\huluwa\葫芦娃-微店截流.exe
③ 等 9422 就绪（约 6 秒）
④ 再打开微信小店（点商品卡片 / 或 weixin://dl/business/?appid=wx8a54a5e2d4f33307）
⑤ attached 由 0 → 1，execContexts 出现 5 个 servicewechat.com 上下文
⑥ 调 9422 或 18802 的采集接口
```

**反例（均实测失败）**：只重开 H（小程序仍在）、只重开小程序（H 仍在）、在残留状态下造新进程抢注入。

**脚本化**：`D:\huluwa_clone\tools\一键顺序.ps1`（`-Check` / `-Reset` / `-Watch N`）、`tools\抓连接.ps1`。

---

## 4. 数据契约（标准商品字段）

### 4.1 字段定义

| 字段 | 类型 | 必填 | 说明 |
|:--|:--|:--:|:--|
| `source` | string | ✔ | 通道标识，如 `huluwa:/collect/keyword` |
| `query` | string | ✔ | 触发采集的关键词 |
| `product_id` | string | ✔ | 平台商品 ID（去重主键） |
| `title` | string | ✔ | 商品标题原文 |
| `price_text` | string | ○ | 原始展示价（含 ¥ / 区间） |
| `price_value` | number\|null | ○ | 解析后价格；**缺失必须为 null，不得写 0** |
| `currency` | string | ✔ | 固定 `CNY` |
| `image_url` | string | ○ | 主图 URL |
| `product_url` | string\|null | ○ | 商品页链接；**当前通道取不到，实测覆盖率 0%** |
| `shop_name` | string | ○ | 店铺名 |
| `sales_text` | string | ○ | 销量原文（"已售508"） |
| `sales_value` | number\|null | ○ | 解析后销量 |
| `appid` | string | ○ | 小程序 appid |
| `collected_at` | ISO8601 | ✔ | 采集时刻（带时区） |
| `page_no` | number\|null | ○ | 来源页码 |
| `raw_fields` | object | ○ | 仅允许留存的商品字段；**禁止放 Cookie / token / 签名 / 个人信息** |
| `quality_flags` | string[] | ○ | 质量标记，如 `no_price` / `no_sales` / `no_url` |

### 4.2 去重键
优先 `product_id`；缺失时用 `(title 规范化 + shop_name + price_value)` 组合键。

### 4.3 实测覆盖率（fixture `fixtures/products-25459-20.json`，20 条）

| 字段 | 覆盖 |
|:--|--:|
| `product_id` / `title` / `price_value` / `image_url` / `shop_name` / `appid` | **100%** |
| `sales_value` | **75%** |
| `product_url` | **0%** |

---

## 5. 当前链路（事实拓扑）

```
微上微 client(微上微.pyw)
   ↓ HTTP 18802
server.js (52252) ── lib/engine.js ──→ 9422 /collect/*
                                        ↓
                              H driver node(59828, 父 54016)
                                        ↓ frida attach
                              WeChatAppEx (RadiumWMPF\25459)
                                        ↑ 9421 WS（proxy-service 22052 接入）
                                        ↓ 62000 CDP 代理（当前无客户端）
```

---

## 6. 已知限制与未知项

| # | 项 | 级别 |
|:--|:--|:--|
| 1 | 微上微依赖 H 运行（`engine.running=false` 但 `attached=1`，即借用 H 的驱动通道） | `[事实]` |
| 2 | `product_url` 当前通道取不到（0/20） | `[事实]` |
| 3 | 9421 由 `proxy-service.exe` 接入，与上游"等 miniapp 连入"的语义不一致 | `[未知]`（两种假设见 UPSTREAM_COMPARISON §5） |
| 4 | `Weixin.exe` 主进程在 frida 枚举中不可见 | `[事实]`；原因 `[未知]` |
| 5 | 商品详情级字段（SKU、详情图、视频）需 `/collect/product` / `/collect/shop/deep`，本轮未系统测覆盖率 | `[未知]` |
| 6 | WMPF 若被微信热更新到 25558 / 25710 / 25715，本地表（最大 25510）将不覆盖 | `[推断]`（上游仓库已有这三张表） |
| 7 | 采集依赖 H 下发的脚本？——**否**。实测 `/collect/*` 在无卡密状态下正常返回真实数据 | `[事实]`（推翻早前"缺脚本"结论） |

---

## 7. 本轮未做的事（明确边界）

- 未向微信进程注入任何东西；未修改 H 的 `index.jsc` / `hook.js` / 地址表。
- 未猜测或重放 9421 首包；未改写 CDP 过滤逻辑。
- 未安装任何根证书；未对流量做 MITM。
- 未编译、未运行上游仓库代码（只做文件级读取与字段比对）。

## 8. 复跑方式

```powershell
# 状态
Invoke-RestMethod http://127.0.0.1:9422/drive/status | ConvertTo-Json -Depth 4
# 一次采集
Invoke-WebRequest -Uri "http://127.0.0.1:9422/collect/keyword?kw=%E8%90%BD%E5%9C%B0%E7%81%AF&maxPages=1&delayMs=600" -Method POST -UseBasicParsing
# 顺序守护
D:\huluwa_clone\tools\一键顺序.ps1 -Check
```

**证据文件**：`research\evidence\hashes.md`（上游抓取物与本地关键文件 SHA256）、`research\fixtures\products-25459-20.json`。
