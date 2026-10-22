const path=require('path'), fs=require('fs'), cp=require('child_process');
const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
const GADGET='D:\\huluwa_clone\\tools\\frida-gadget.dll';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const np=cp.spawn('notepad.exe',[],{detached:true,stdio:'ignore'});
  await sleep(2000);
  const pid=np.pid;
  console.log('pid=',pid);
  try{ await frida.injectLibraryFile(pid, GADGET, 'frida_agent_main', ''); console.log('inject call returned OK'); }
  catch(e){ console.log('inject ERR '+e.message); }
  await sleep(6000);
  const mods = cp.execSync(`powershell -NoProfile -Command "(Get-Process -Id ${pid}).Modules | Where-Object { $_.ModuleName -match 'gadget|frida' } | Select-Object ModuleName,ModuleMemorySize | Format-Table -AutoSize | Out-String"`,{encoding:'utf8'});
  console.log('modules:', mods.trim() || '(none)');
  console.log('proof=', fs.existsSync('D:\\huluwa_clone\\logs\\gadget-proof.txt') ? JSON.stringify(fs.readFileSync('D:\\huluwa_clone\\logs\\gadget-proof.txt','utf8')) : 'MISSING');
  console.log('alive=', !cp.execSync(`powershell -NoProfile -Command "if(Get-Process -Id ${pid} -EA 0){'1'}else{'0'}"`,{encoding:'utf8'}).trim().startsWith('0'));
  process.exit(0);
})().catch(e=>{console.log('FATAL '+e.message);process.exit(1)});
