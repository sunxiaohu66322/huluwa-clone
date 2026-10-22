const { normalizeProduct } = require("D:/huluwa_clone/lib/parse");
const store = require("D:/huluwa_clone/lib/store");
const raw = { productId:"__SELFTEST_9999", title:"自测商品", sellingPrice:99.9,
              shop:"测试店铺", salesText:"已售123", evalCount:45, shopSold:888, appid:"wxtest" };
const n = normalizeProduct(raw, "detail");
const rec = {
  productId: String(n.product_id), title: n.title,
  shop: n.shop_name, shopId: n.shop_id, appid: n.appid,
  price: n.price_min, priceMax: n.price_max,
  salesText: n.sales_text,
  evalCount: n.eval_count == null ? null : n.eval_count,
  shopSold: n.shop_sold == null ? null : n.shop_sold,
  skuCount: n.sku_count, skus: n.skus,
  images: [], detailImgs: [], qualImgs: [], videos: [], videoCount: 0,
  captureLevel: "detail", source: "selftest", collectedAt: new Date().toISOString(),
};
store.upsertProduct(rec);
const back = store.getProduct("__SELFTEST_9999");
console.log("落库读回 ->", JSON.stringify({
  shop: back && back.shop, sales: back && back.salesText,
  eval: back && back.evalCount, shopSold: back && back.shopSold, price: back && back.price
}));
store.removeProduct("__SELFTEST_9999");
const after = [...require("D:/huluwa_clone/lib/store").listProducts({limit:2000}).items].filter(r=>r.productId==="__SELFTEST_9999").length;
console.log("已清理 ->", after === 0);
