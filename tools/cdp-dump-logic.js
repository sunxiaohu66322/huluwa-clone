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
    return r.result&&r.result.result?r.result.result.value:null;};
  console.log('== 内联脚本总长 ==');
  console.log(await ev(`[...document.querySelectorAll('script:not([src])')].map(s=>s.textContent.length).join(',')`));
  console.log('== 匹配 inject/attach/接入/appservice 的代码片段 ==');
  const dump = await ev(`(()=>{const t=[...document.querySelectorAll('script:not([src])')].map(s=>s.textContent).join('\\n/*----*/\\n');
    const out=[];const re=/(inject|attach|接入|appservice|9421|wechatFound)/g;let m;
    while((m=re.exec(t))&&out.length<28){const a=Math.max(0,m.index-160);out.push(t.slice(a,m.index+220).replace(/\\s+/g,' '))}
    return out.join('\\n@@@\\n')})()`);
  console.log(dump);
  ws.close(); process.exit(0);
})().catch(e=>{console.log('ERR '+e.message);process.exit(1)});
