const http=require('http');
const get=u=>new Promise((res,rej)=>{http.get(u,r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>res(d))}).on('error',rej)});
(async()=>{
  const list=JSON.parse(await get('http://127.0.0.1:9223/json/list'));
  const page=list.find(t=>t.type==='page');
  const ws=new WebSocket(page.webSocketDebuggerUrl);
  let id=0; const waits=new Map();
  const send=(m,p={})=>new Promise(r=>{const i=++id;waits.set(i,r);ws.send(JSON.stringify({id:i,method:m,params:p}))});
  ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&waits.has(m.id)){waits.get(m.id)(m);waits.delete(m.id)}};
  await new Promise(r=>ws.onopen=r);
  const ev=async(x)=>{const r=await send('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:true});
    if(r.result&&r.result.exceptionDetails) return 'EXC '+JSON.stringify(r.result.exceptionDetails.exception&&r.result.exceptionDetails.exception.description||'');
    return r.result&&r.result.result?r.result.result.value:null;};

  console.log('--- 当前状态元素 ---');
  console.log(await ev(`(()=>{const ids=['connText','statusbar','wmState','storeState','connDot'];const o={};for(const i of ids){const e=document.getElementById(i); if(e) o[i]=e.innerText||e.className||'?'}return JSON.stringify(o)})()`));
  console.log('--- 含"重新检测/未连接小店"的元素 ---');
  console.log(await ev(`JSON.stringify([...document.querySelectorAll('*')].filter(e=>e.children.length===0&&/重新检测|未连接小店|正在接入/.test(e.innerText||'')).map(e=>e.tagName+'#'+e.id+'.'+e.className+' :: '+(e.innerText||'').trim().slice(0,40)).slice(0,10))`));
  console.log('--- 点击「重新检测」 ---');
  console.log(await ev(`(()=>{const el=[...document.querySelectorAll('*')].find(e=>e.children.length===0&&/重新检测/.test(e.innerText||''));if(!el)return 'NOT_FOUND';el.click();return 'CLICKED '+(el.id||el.className||el.tagName)})()`));
  await new Promise(r=>setTimeout(r,6000));
  console.log('--- 6 秒后状态 ---');
  console.log(await ev(`(()=>{const b=document.body.innerText;const m=b.match(/未连接小店|已连接[^\\n]*|正在接入[^\\n]*/g);return JSON.stringify(m)})()`));
  console.log(await ev(`JSON.stringify(document.body.innerText.slice(-400))`));
  ws.close(); process.exit(0);
})().catch(e=>{console.log('ERR '+e.message);process.exit(1)});
