const fs=require('fs');
const auth=require('./authClient.js');
auth.loadConfig(__dirname,true);
(async()=>{
  const r=await auth.login('QBQF8BQF7AFVQMRM');
  if(!r||!r.ok){ console.log('login failed'); process.exit(1); }
  await auth.fetchScripts();
  const st=auth.getState();
  fs.writeFileSync(__dirname+'\\state_full.json',JSON.stringify(st,null,2),'utf8');
  console.log('token=',st.token);
  console.log('machine=',st.machine);
  console.log('scriptVersion=',st.scriptVersion,'scriptEnc=',st.scriptEnc);
  console.log('scriptKey=',st.scriptKey?('len='+st.scriptKey.length+' '+st.scriptKey.slice(0,40)+'...'):'(empty)');
  const keys=Object.keys(st.scripts||{});
  console.log('scripts keys(',keys.length,'):',keys.join(','));
  process.exit(0);
})().catch(e=>{ console.log('ERR '+e.message); process.exit(1); });
