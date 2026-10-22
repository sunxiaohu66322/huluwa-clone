const path=require('path'), cp=require('child_process');
const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
const GADGET='D:\\huluwa_clone\\tools\\frida-gadget.dll';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ps=c=>cp.execFileSync('powershell.exe',['-NoProfile','-Command',c],{encoding:'utf8'}).trim();
const pid=Number(process.argv[2]);
(async()=>{
  console.log('目标 pid='+pid);
  // 1) 先试 frida attach
  try{ const d=await frida.getLocalDevice(); const s=await d.attach(pid);
    console.log('  ATTACH OK'); 
    try{ const sc=await s.createScript('send("PWNED "+Process.id)'); sc.message.connect(m=>console.log('  MSG',JSON.stringify(m.payload))); await sc.load(); await sleep(1000);}catch(e){console.log('  script fail',e.message)}
    await s.detach(); console.log('  ★★ attach 成功，可用');
  }catch(e){ console.log('  attach FAIL: '+e.message) }
  // 2) 再试 gadget
  try{ await frida.injectLibraryFile(pid,GADGET,'frida_gadget_start',''); await sleep(2500);
    const info=ps(`try{$p=Get-Process -Id ${pid} -EA 0;if($p){$g=($p.Modules|?{$_.ModuleName -match 'gadget'}).Count;"alive=1 gadget=$g"}else{"alive=0"}}catch{"modunreadable"}`);
    console.log('  gadget ->', info);
  }catch(e){ console.log('  gadget ERR: '+e.message) }
  process.exit(0);
})().catch(e=>{console.log('FATAL '+e.message);process.exit(1)});
