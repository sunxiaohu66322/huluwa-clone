const path=require('path');
const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
(async()=>{
  const d=await frida.getLocalDevice();
  console.log('device=',d.name, frida.version||'');
  const ps=await d.enumerateProcesses();
  const wx=ps.filter(p=>/WeChatAppEx|Weixin/i.test(p.name));
  console.log('wx procs=',wx.length);
  console.log(wx.slice(0,6).map(p=>p.pid+':'+p.name).join(' '));
  // 试 attach 前 3 个 WeChatAppEx
  for (const p of wx.filter(x=>/WeChatAppEx/i.test(x.name)).slice(0,3)) {
    try {
      const s=await d.attach(p.pid);
      console.log('ATTACH_OK pid='+p.pid);
      try {
        const sc=await s.createScript('send({ok:true,arch:Process.arch,ptr:Process.pointerSize})');
        sc.message.connect(m=>console.log('MSG pid='+p.pid+' '+JSON.stringify(m.payload)));
        await sc.load();
        await new Promise(r=>setTimeout(r,1200));
      } catch(e2){ console.log('SCRIPT_FAIL pid='+p.pid+' '+e2.message) }
      await s.detach();
    } catch(e){
      console.log('ATTACH_FAIL pid='+p.pid+' :: '+e.message);
    }
  }
  process.exit(0);
})().catch(e=>{console.log('FATAL '+e.message);process.exit(1)});
