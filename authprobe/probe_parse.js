const fs=require('fs');
const auth=require('./authClient.js');
auth.loadConfig(__dirname,true);
(async()=>{
  const r=await auth.login('QBQF8BQF7AFVQMRM');
  console.log('login ok=',r&&r.ok);
  if(!(r&&r.ok)){ process.exit(1); }
  const trials=[
    {kind:'detail', raw:'10000063699119'},
    {kind:'product', raw:'10000063699119'},
    {kind:'detail', raw:JSON.stringify([{i:'10000063699119',a:''}])},
  ];
  for(const t of trials){
    try{
      const res=await auth.parse(t);
      const s=JSON.stringify(res);
      console.log('--- kind='+t.kind+' rawType='+(typeof t.raw)+' ---');
      console.log('ok=',res&&res.ok,'keys=',res?Object.keys(res).join(','):'-','len='+s.length);
      console.log('head='+s.slice(0,500));
      if(res&&res.ok){ fs.writeFileSync(__dirname+'\\parse_resp_'+t.kind+'.json',JSON.stringify(res,null,2),'utf8'); console.log('saved'); }
    }catch(e){ console.log('ERR '+e.message); }
  }
  process.exit(0);
})().catch(e=>{ console.log('FATAL '+e.message); process.exit(1); });
