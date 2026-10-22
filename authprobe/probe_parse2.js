const fs=require('fs');
const auth=require('./authClient.js');
auth.loadConfig(__dirname,true);
const APPID='wx4b77c878a54c833c';
const PID='10000063699119';
(async()=>{
  const r=await auth.login('QBQF8BQF7AFVQMRM');
  if(!(r&&r.ok)){ console.log('login fail'); process.exit(1); }
  const trials=[
    ['arr_obj_i_a', [{i:PID,a:APPID}]],
    ['arr_obj_productId', [{productId:PID,appid:APPID}]],
    ['arr_obj_id_appid', [{id:PID,appid:APPID}]],
    ['arr_str', [PID]],
    ['obj_i_a', {i:PID,a:APPID}],
  ];
  for(const [name,raw] of trials){
    try{
      const res=await auth.parse({kind:'detail', raw});
      const c=res&&res.count, n=res&&res.items?res.items.length:-1;
      console.log(name.padEnd(20),'count=',c,'items=',n, res&&res.ok?'':'msg='+(res&&res.msg));
      if(c>0){
        fs.writeFileSync(__dirname+'\\parse_ok_'+name+'.json',JSON.stringify(res,null,2),'utf8');
        console.log('  ★ 命中！已保存 parse_ok_'+name+'.json');
        const it=res.items[0];
        console.log('  item keys=',Object.keys(it).join(','));
        console.log('  head=',JSON.stringify(it).slice(0,600));
        break;
      }
    }catch(e){ console.log(name,'ERR',e.message); }
  }
  process.exit(0);
})().catch(e=>{ console.log('FATAL '+e.message); process.exit(1); });
