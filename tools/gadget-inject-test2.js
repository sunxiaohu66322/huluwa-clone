const path=require('path'), fs=require('fs'), cp=require('child_process');
const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
const GADGET='D:\\huluwa_clone\\tools\\frida-gadget.dll';
const PROOF='D:\\huluwa_clone\\logs\\gadget-proof.txt';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function tryInject(label, pid){
  for (const variant of ['null','omit','empty']) {
    try{
      if (variant==='null') await frida.injectLibraryFile(pid, GADGET, 'frida_agent_main', null);
      else if (variant==='omit') await frida.injectLibraryFile(pid, GADGET, 'frida_agent_main');
      else await frida.injectLibraryFile(pid, GADGET, 'frida_agent_main', '');
      console.log(`  ${label} variant=${variant} -> CALL_RETURNED`);
    }catch(e){ console.log(`  ${label} variant=${variant} -> ERR ${e.message}`); }
    await sleep(2500);
    if (fs.existsSync(PROOF)) { console.log(`  ★ ${label} PROOF FOUND via ${variant}`); return true; }
  }
  return false;
}
(async()=>{
  console.log('gadget=', GADGET, fs.existsSync(GADGET));
  const np=cp.spawn('notepad.exe',[],{detached:true,stdio:'ignore'});
  await sleep(2500);
  console.log('notepad pid=',np.pid);
  const ok = await tryInject('notepad', np.pid);
  if (fs.existsSync(PROOF)) console.log('proof content=', JSON.stringify(fs.readFileSync(PROOF,'utf8')));
  cp.exec('taskkill /F /PID '+np.pid,()=>{});
  process.exit(ok?0:2);
})().catch(e=>{console.log('FATAL '+e.message);process.exit(1)});
