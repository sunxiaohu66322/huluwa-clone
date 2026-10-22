const http = require('http');
function get(u){return new Promise((res,rej)=>{http.get(u,r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>res(d))}).on('error',rej)})}
(async()=>{
  const list = JSON.parse(await get('http://127.0.0.1:9223/json/list'));
  const page = list.find(t=>t.type==='page');
  if(!page){console.log('NO_PAGE');process.exit(1)}
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id=0; const waits=new Map();
  const send=(method,params={})=>new Promise(r=>{const i=++id;waits.set(i,r);ws.send(JSON.stringify({id:i,method,params}))});
  ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&waits.has(m.id)){waits.get(m.id)(m);waits.delete(m.id)}};
  await new Promise(r=>ws.onopen=r);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true});
    return r.result && r.result.result ? r.result.result.value : JSON.stringify(r.result);
  };
  console.log('=== 页面文字(前1500) ===');
  console.log((await ev('document.body.innerText')||'').slice(0,1500));
  console.log('\n=== 所有可点元素 ===');
  console.log(await ev(`JSON.stringify([...document.querySelectorAll('button,a,input,select,[onclick],[class*=btn],[class*=tab]')].slice(0,60).map((e,i)=>i+':'+(e.tagName)+'|'+(e.id||'')+'|'+(e.className||'').toString().slice(0,30)+'|'+(e.innerText||e.value||e.placeholder||'').trim().slice(0,20))))`));
  ws.close();
})().catch(e=>{console.log('ERR '+e.message);process.exit(1)});
