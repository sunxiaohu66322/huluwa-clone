const { normalizeProduct } = require("D:/huluwa_clone/lib/parse");
const cases = {
  "关键词接口(shop/salesText)": { productId:"10000217053890", title:"中古风落地灯", sellingPrice:106.9, shop:"京选创意灯具省钱超市", salesText:"已售5230", appid:"wxf4539a78b8d02f84" },
  "详情接口(shopName/totalSold)": { id:"10001760059258", title:"日本进口led落地灯", sellingPrice:56.26, shopName:"玩木真甄选", totalSold:4964, evalCount:128, appid:"wx21fcd1cce1a6e1e0" },
  "详情原始(shopCard/profileInfo)": { productId:"10001234567890", title:"复古台灯", sellingPrice:88, shopCard:{ profileInfo:{ nickname:"聚鑫坊百货", appid:"wxabc" } }, salesWording:"已售1.2万" },
};
for (const [tag,o] of Object.entries(cases)) {
  const n = normalizeProduct(o, "detail");
  console.log(tag.padEnd(30), "->", JSON.stringify({id:n.product_id, price:n.price_min, shop:n.shop_name, sales:n.sales_text, eval:n.eval_count, appid:n.appid}));
}
