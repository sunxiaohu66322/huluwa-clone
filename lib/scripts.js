'use strict';
/**
 * 我们在页面里执行的取数脚本（替代原软件"服务器下发"的那两段）
 *
 * 原软件的 extractScript / stateScript 内容拿不到（服务器加密下发），
 * 所以这里自己写：不猜字段、只做「已知字段精确取 + 全量深度扫描兜底」。
 * 好处是微信改版后大概率仍然能用 —— 这也是"功能只多不少"的一部分。
 *
 * 脚本在 appservice 环境执行，必须返回字符串（引擎按字符串收）。
 * 注意：这段代码会被字符串化后注入，别用模板字面量、别引用外部变量。
 */

const DETAIL_JS = [
  '(function(){',
  '  try{',
  '    var out={ok:false,route:"",productId:"",raw:null,fields:{}};',
  '    var ps=(typeof getCurrentPages==="function")?getCurrentPages():[];',
  '    if(!ps||!ps.length){out.err="no-pages";return JSON.stringify(out);}',
  '    // 选页：优先 productDetail 路由，其次带 productId 的 options，最后取栈顶',
  '    var page=null,i;',
  '    for(i=ps.length-1;i>=0;i--){',
  '      var r=String((ps[i]&&ps[i].route)||"");',
  '      if(r.indexOf("productDetail")>=0){page=ps[i];break;}',
  '    }',
  '    if(!page){',
  '      for(i=ps.length-1;i>=0;i--){',
  '        var o=(ps[i]&&ps[i].options)||{};',
  '        if(o.productId){page=ps[i];break;}',
  '      }',
  '    }',
  '    if(!page)page=ps[ps.length-1];',
  '    out.route=String(page.route||"");',
  '    var opt=page.options||{};',
  '    out.productId=String(opt.productId||opt.id||"");',
  '',
  '    // 深度扫描：把所有像"商品信息"的键收进来（应对改版最有效的办法）',
  '    var KNOWN_TITLE=["title","goodsName","productName","name"];',
  '    var KNOWN_VIDEO=["headVideoInfo","videoInfo","video","videos","videoList","mediaList"];',
  '    var KNOWN_IMG=["headImgs","images","imageList","imgs","pics","gallery","detailImgs","detailImages"];',
  '    var KNOWN_SKU=["skuBase","skuCore","skus","sku","skuList","specs","specList"];',
  '    var KNOWN_PRICE=["price","priceText","sellingPrice","minPrice","maxPrice","subPrice"];',
  '    var found={};',
  '    var seen=0;',
  '    function isObj(v){return v&&typeof v==="object";}',
  '    function scan(node,path,depth){',
  '      if(!isObj(node)||depth>9||seen>20000)return;',
  '      seen++;',
  '      var keys=Object.keys(node);',
  '      for(var k=0;k<keys.length;k++){',
  '        var key=keys[k],val=node[key];',
  '        try{',
  '          if(KNOWN_VIDEO.indexOf(key)>=0&&!found.video){found.video={path:path+"."+key,val:val};}',
  '          if(KNOWN_IMG.indexOf(key)>=0&&!found.img){found.img={path:path+"."+key,val:val};}',
  '          if(KNOWN_SKU.indexOf(key)>=0&&!found.sku){found.sku={path:path+"."+key,val:val};}',
  '          if(KNOWN_TITLE.indexOf(key)>=0&&!found.title&&typeof val==="string"&&val.length>2&&val.length<300){found.title={path:path+"."+key,val:val};}',
  '          if(KNOWN_PRICE.indexOf(key)>=0&&!found.price){found.price={path:path+"."+key,val:val};}',
  '        }catch(e){}',
  '        if(isObj(val))scan(val,path+"."+key,depth+1);',
  '      }',
  '    }',
  '    var data=page.data||{};',
  '    scan(data,"data",0);',
  '    // 兼容老版本：rawData / __rawData',
  '    var raw=data.rawData||data.__rawData||null;',
  '    if(raw)scan(raw,"raw",0);',
  '',
  '    if(found.title)out.fields.title=found.title.val;',
  '    out.raw=data;',
  '',
  '    // —— 视频地址：三路已知字段 + 递归兜底（与宿主端 video.js 同策略）',
  '    var vids=[];',
  '    function pushUrl(u,k){',
  '      if(typeof u!=="string")return;',
  '      var s=u.trim();',
  '      if(s.length<10||s.length>4000)return;',
  '      if(!/^https?:\\/\\//i.test(s))return;',
  '      vids.push({url:s,key:k});',
  '    }',
  '    function walkVideos(node,depth){',
  '      if(!isObj(node)||depth>10)return;',
  '      if(Array.isArray(node)){for(var q=0;q<node.length;q++)walkVideos(node[q],depth+1);return;}',
  '      var ks=Object.keys(node);',
  '      for(var z=0;z<ks.length;z++){',
  '        var kk=ks[z],vv=node[kk];',
  '        if(typeof vv==="string"){',
  '          if(/\\.(mp4|m3u8|m4v|mov)(\\?|$)/i.test(vv)||/(videoplay|getvideo|playurl|stodownload)/i.test(vv))pushUrl(vv,kk);',
  '        }else if(isObj(vv)){walkVideos(vv,depth+1);}',
  '      }',
  '    }',
  '    if(found.video)walkVideos(found.video.val,0);',
  '    walkVideos(data,0);',
  '    var uniq={},videoUrls=[];',
  '    for(var v=0;v<vids.length;v++){ if(!uniq[vids[v].url]){uniq[vids[v].url]=1;videoUrls.push(vids[v]);} }',
  '    out.fields.videos=videoUrls;',
  '    out.fields.images=(found.img&&found.img.val)||null;',
  '    out.fields.sku=(found.sku&&found.sku.val)||null;',
  '    out.fields.price=(found.price&&found.price.val)||null;',
  '    out.ok=!!(out.fields.title||videoUrls.length||out.fields.sku);',
  '    // 控制体积：raw 超过 200KB 就丢掉，只留字段',
  '    var txt="";',
  '    try{txt=JSON.stringify(out.raw||{});}catch(e){txt="";}',
  '    if(txt.length>200000)out.raw=null;',
  '    return JSON.stringify(out);',
  '  }catch(e){',
  '    return JSON.stringify({ok:false,err:String((e&&e.message)||e)});',
  '  }',
  '})()',
].join('\n');

/** 页面状态探针：判断当前停在哪一页（列表 / 详情 / 店铺） */
const STATE_JS = [
  '(function(){',
  '  try{',
  '    var ps=(typeof getCurrentPages==="function")?getCurrentPages():[];',
  '    var p=ps[ps.length-1];',
  '    var route=String((p&&p.route)||"");',
  '    var o=(p&&p.options)||{};',
  '    var d=(p&&p.data)||{};',
  '    var list=d.productList||d.searchResultList||d.goodsList||[];',
  '    return JSON.stringify({',
  '      route:route,',
  '      pageCount:ps.length,',
  '      productId:String(o.productId||o.id||""),',
  '      listLen:Array.isArray(list)?list.length:0,',
  '      hasMore:!!(d.hasMore||d.has_next||d.canLoadMore),',
  '      isDetail:route.indexOf("productDetail")>=0,',
  '      title:String(d.title||(d.shop&&d.shop.item&&d.shop.item.title)||"")',
  '    });',
  '  }catch(e){return JSON.stringify({err:String((e&&e.message)||e)});}',
  '})()',
].join('\n');

/**
 * 交给引擎的脚本包。
 * 引擎按 key 取用；我们把同一份代码挂在所有已知别名上，
 * 这样无论它认哪一个名字（extractScript / stateScript / SHOP_EXTRACT_JS…）都能命中。
 */
function buildScriptBundle() {
  const extract = DETAIL_JS;
  const state = STATE_JS;
  return {
    // 原软件服务器下发的那两个名字
    extractScript: extract,
    stateScript: state,
    // 驱动内置常量名（万一它优先用服务器覆盖版）
    SHOP_EXTRACT_JS: extract,
    FEED_EXTRACT_JS: extract,
    SHOP_DETAIL_JS: extract,
    MEM_PRODUCT_JS: extract,
    // 我们自己的别名
    detail: extract,
    state: state,
  };
}

module.exports = { DETAIL_JS, STATE_JS, buildScriptBundle };
