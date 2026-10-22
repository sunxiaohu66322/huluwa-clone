const path=require('path');
const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
(async()=>{
  const d=await frida.getLocalDevice();
  const ps=await d.enumerateProcesses();
  const targets=[...ps.filter(p=>/notepad/i.test(p.name)), ...ps.filter(p=>/node\.exe/i.test(p.name))];
  for(const p of targets.slice(0,3)){
    try{
      const s=await d.attach(p.pid);
      const sc=await s.createScript('send("HELLO "+Process.arch)');
      sc.message.connect(m=>console.log('  MSG '+p.pid+' '+JSON.stringify(m.payload)));
      await sc.load();
      await new Promise(r=>setTimeout(r,800));
      console.log('OK   pid='+p.pid+' '+p.name);
      await s.detach();
    }catch(e){ console.log('FAIL pid='+p.pid+' '+p.name+' :: '+e.message) }
  }
  process.exit(0);
})().catch(e=>{console.log('FATAL '+e.message);process.exit(1)});
