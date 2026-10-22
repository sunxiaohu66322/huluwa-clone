const path=require('path'), cp=require('child_process');
const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
const GADGET='D:\\huluwa_clone\\tools\\frida-gadget.dll';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sh=c=>cp.execSync(`powershell -NoProfile -Command "${c}"`,{encoding:'utf8'}).trim();
(async()=>{
  const pid=46004;
  console.log('注入前 27042:', sh(`(Get-NetTCPConnection -LocalPort 27042 -EA 0 | Measure-Object).Count`));
  try{ await frida.injectLibraryFile(pid, GADGET, 'frida_gadget_start', ''); console.log('inject returned'); }
  catch(e){ console.log('inject ERR '+e.message); }
  for (let i=0;i<6;i++){
    await sleep(1500);
    const n = sh(`(Get-NetTCPConnection -LocalPort 27042 -EA 0 | Measure-Object).Count`);
    const own = sh(`(Get-NetTCPConnection -LocalPort 27042 -EA 0 | Select-Object -First 1).OwningProcess`);
    console.log(`  t+${(i+1)*1.5}s 27042 sockets=${n} owner=${own}`);
    if (n!=='0') break;
  }
  process.exit(0);
})().catch(e=>{console.log('FATAL '+e.message);process.exit(1)});
