const path=require('path'); const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
(async()=>{
  const d=await frida.getLocalDevice();
  const ps=await d.enumerateProcesses();
  const t=ps.find(p=>/notepad/i.test(p.name));
  if(!t){ console.log('NO_NOTEPAD'); process.exit(1); }
  try{
    const s=await d.attach(t.pid);
    const sc=await s.createScript('send("hello from "+Process.arch);');
    sc.message.connect(m=>console.log('MSG '+JSON.stringify(m.payload)));
    await sc.load();
    console.log('NOTEPAD_ATTACH_OK pid='+t.pid);
  }catch(e){ console.log('NOTEPAD_FAIL '+e.message); }
  setTimeout(()=>process.exit(0),3000);
})();
