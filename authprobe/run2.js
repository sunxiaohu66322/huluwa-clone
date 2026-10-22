const fs=require('fs');
const auth=require('./authClient.js');
auth.loadConfig(__dirname,true);
(async()=>{
  // 直接调用内部 post 不可行，但 fetchScripts 后 state 已更新
  const r=await auth.login('QBQF8BQF7AFVQMRM');
  if(!r||!r.ok){ console.log('login failed'); process.exit(1); }
  const s=await auth.fetchScripts();
  // 探测导出的接口，看能否取到 state / key
  console.log('exports:', Object.keys(auth).join(','));
  // 尝试常见 getter
  for(const k of ['getScripts','getState','getScriptKey','scriptKey','getScriptInfo','state']){
    if(typeof auth[k]==='function'){ try{ console.log(k+'()=',JSON.stringify(auth[k]()).slice(0,300)); }catch(e){ console.log(k+' err '+e.message); } }
    else if(auth[k]!==undefined){ console.log(k+'=',JSON.stringify(auth[k]).slice(0,300)); }
  }
  process.exit(0);
})().catch(e=>{ console.log('ERR '+e.message); process.exit(1); });
