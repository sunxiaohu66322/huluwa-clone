const path=require('path'), fs=require('fs'), cp=require('child_process');
const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
const GADGET='D:\\huluwa_clone\\tools\\frida-gadget.dll';
const PROOF='D:\\huluwa_clone\\logs\\gadget-proof.txt';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const np=cp.spawn('notepad.exe',[],{detached:true,stdio:'ignore'});
  await sleep(2000); const pid=np.pid; console.log('pid=',pid);
  for (const ep of ['frida_gadget_start','frida_gadget_controller_start']) {
    try { await frida.injectLibraryFile(pid, GADGET, ep, ''); console.log('inject via', ep, 'returned'); }
    catch(e){ console.log('inject via', ep, 'ERR', e.message); continue; }
    await sleep(5000);
    const alive = cp.execSync(`powershell -NoProfile -Command "if(Get-Process -Id ${pid} -EA 0){'1'}else{'0'}"`,{encoding:'utf8'}).trim();
    const mods = cp.execSync(`powershell -NoProfile -Command "try{(Get-Process -Id ${pid} -EA 0).Modules | ?{$_.ModuleName -match 'gadget'} | %{$_.ModuleName}}catch{}"`,{encoding:'utf8'}).trim();
    console.log('  alive='+alive+' modules='+(mods||'(none)')+' proof='+(fs.existsSync(PROOF)?'YES':'no'));
    if (fs.existsSync(PROOF)) { console.log('  PROOF:', fs.readFileSync(PROOF,'utf8').trim()); break; }
    if (alive==='0') { console.log('  → 进程崩了，换下一个 entrypoint'); continue; }
  }
  cp.exec('taskkill /F /IM notepad.exe',()=>{});
  process.exit(0);
})().catch(e=>{console.log('FATAL '+e.message);process.exit(1)});
