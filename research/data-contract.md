# data-contract.md — 标准商品数据契约

**版本**：1.0 · 2026-10-22
**用途**：任一数据通道（H `/collect/*`、自建 CDP、官方导出、OCR 兜底）都必须归一到本契约，下游不再区分来源。
**详细字段说明与实测覆盖率见 `BASELINE.md §4`。**

## 1. 记录结构

```json
{
  "source": "huluwa:/collect/keyword",
  "query": "落地灯",
  "product_id": "10001314901341",
  "title": "复古侘寂ins风竹艺落地灯客厅书房茶室民宿氛围灯",
  "price_text": "¥86",
  "price_value": 86,
  "currency": "CNY",
  "image_url": "https://...",
  "product_url": null,
  "shop_name": "京选创意灯具省钱超市",
  "sales_text": "已售508",
  "sales_value": 508,
  "appid": "wx8a54a5e2d4f33307",
  "collected_at": "2026-10-22T11:52:21+08:00",
  "page_no": null,
  "raw_fields": {},
  "quality_flags": ["no_url"]
}
```

## 2. 硬规则

| # | 规则 | 理由 |
|:--|:--|:--|
| 1 | **缺失值一律 `null`，禁止填 0** | 把"没有销量"写成 0 会让下游误判为"零销量商品" |
| 2 | **`product_id` 为去重主键**；缺失时用 `(规范化 title + shop_name + price_value)` | 实测该字段覆盖率 100%，是最可靠主键 |
| 3 | **`raw_fields` 只存商品字段**，禁止放入 Cookie / token / 签名 / 手机号等 | 日志脱敏底线 |
| 4 | **`collected_at` 必带时区** | 跨机器对账需要 |
| 5 | `quality_flags` 取值：`no_price` / `no_sales` / `no_url` / `no_shop` / `partial_page` | 便于批量筛出"需补采"的记录 |
| 6 | 换通道时，**只允许新增 `source` 取值**，不得改动其余字段语义 | 保证下游无需重写 |

## 3. 各通道的已知缺口（写入 `quality_flags`）

| 通道 | 缺口 | flag |
|:--|:--|:--|
| H `/collect/keyword` | 无商品页链接（实测 0/20） | `no_url` |
| H `/collect/keyword` | 部分商品无销量（实测 5/20） | `no_sales` |
| OCR / 截图 | 无 `product_id`、`image_url`、`appid` | `no_id` `no_image` |
| 自建 CDP | `[未测]` | — |

## 4. 验收

- 同一 fixture（`fixtures/products-25459-20.json`）经适配层往返，字段与本文契约一致；
- 去重后条数可解释（重复商品只留最新 `collected_at`）；
- 任一通道产物都能被同一套导出器写成 CSV/JSON，无需分支代码。
