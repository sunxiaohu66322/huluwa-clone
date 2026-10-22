const path=require('path'),http=require('http');
const RT=path.join(process.env.APPDATA||'','huluwa','driver-runtime');
const WebSocket=require(path.join(RT,'node_modules','ws'));
const PORT=19333;
const get=p=>new Promise((res,rej)=>http.get({host:'127.0.0.1',port:PORT,path:p,timeout:3000},r=>{let b='';r.on('data',d=>b+=d);r.on('end',()=>res(b))}).on('error',rej));
(async()=>{
  const list=JSON.parse(await get('/json/list'));
  const page=list.find(t=>t.type==='page');
  const ws=new WebSocket(page.webSocketDebuggerUrl,{perMessageDeflate:false});
  let id=0;const pend=new Map();
  const call=(m,p)=>new Promise(r=>{const i=++id;pend.set(i,r);ws.send(JSON.stringify({id:i,method:m,params:p}))});
  await new Promise(r=>ws.on('open',r));
  ws.on('message',d=>{const m=JSON.parse(d.toString());if(m.id&&pend.has(m.id)){pend.get(m.id)(m);pend.delete(m.id)}});
  const q=async e=>(await call('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true})).result;
  const btns=await q(`JSON.stringify([...document.querySelectorAll('button,a,[role=button]')].map(e=>({t:(e.innerText||'').trim().slice(0,20),id:e.id})).filter(o=>o.t))`);
  console.log('BUTTONS', btns.result.value);
  const body=await q(`document.body.innerText.replace(/\\n+/g,'|').slice(0,500)`);
  console.log('BODY', body.result.value);
  try{ws.close()}catch{}
  process.exit(0);
})().catch(e=>{console.log('ERR',e.message);process.exit(1)});
