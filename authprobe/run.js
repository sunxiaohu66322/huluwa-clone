const fs=require('fs');
const auth=require('./authClient.js');
auth.loadConfig(__dirname,true);
console.log('enabled=',auth.isEnabled && auth.isEnabled());
(async()=>{
  const r=await auth.login('QBQF8BQF7AFVQMRM');
  console.log('login ok=',r&&r.ok,'msg=',r&&r.msg,'ver=',r&&r.latest);
  if(r&&r.ok){
    const s=await auth.fetchScripts();
    if(s){
      const arr=Array.isArray(s)?s:Object.values(s);
      console.log('scripts count=',arr.length);
      fs.writeFileSync(__dirname+'\\scripts_raw.json',JSON.stringify(s,null,2),'utf8');
      console.log('saved scripts_raw.json');
      arr.slice(0,3).forEach((x,i)=>{
        const t=typeof x==='string'?x:JSON.stringify(x);
        console.log('['+i+'] len='+t.length+' head='+t.slice(0,160).replace(/\n/g,'\\n'));
      });
    } else console.log('fetchScripts -> null');
  }
  process.exit(0);
})().catch(e=>{ console.log('ERR '+e.message); process.exit(1); });
