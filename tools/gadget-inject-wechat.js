const path=require('path'), fs=require('fs'), cp=require('child_process');
const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
const GADGET='D:\\huluwa_clone\\tools\\frida-gadget.dll';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sh=c=>cp.execSync(`powershell -NoProfile -Command "${c}"`,{encoding:'utf8'}).trim();
(async()=>{
  // 选 3 个加载 flue.dll 的 renderer 试注
  const targets=[46004,57116,39340];
  for (const pid of targets) {
    const before = sh(`if(Get-Process -Id ${pid} -EA 0){'1'}else{'0'}`);
    if (before!=='1'){ console.log(pid,'已不存在'); continue; }
    console.log('--- 目标 pid='+pid+' 存在 ---');
    try { await frida.injectLibraryFile(pid, GADGET, 'frida_gadget_start', ''); console.log('  注入调用返回 OK'); }
    catch(e){ console.log('  注入 ERR '+e.message); continue; }
    await sleep(5000);
    const alive = sh(`if(Get-Process -Id ${pid} -EA 0){'1'}else{'0'}`);
    const mods = sh(`try{(Get-Process -Id ${pid} -EA 0).Modules | ?{$_.ModuleName -match 'gadget'} | %{$_.ModuleName}}catch{}`);
    console.log('  alive='+alive+' gadgetModule='+(mods||'(none)'));
    if (alive==='1' && mods) { console.log('  ★★ 注入成功：pid='+pid+' 已加载 frida-gadget.dll'); }
    if (alive==='0') { console.log('  → 进程崩溃，换下一个'); }
  }
  console.log('proof=', fs.existsSync('D:\\huluwa_clone\\logs\\gadget-proof.txt')?'YES':'no');
  process.exit(0);
})().catch(e=>{console.log('FATAL '+e.message);process.exit(1)});
