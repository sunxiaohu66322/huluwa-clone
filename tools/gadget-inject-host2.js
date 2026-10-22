const path=require('path'), cp=require('child_process');
const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
const GADGET='D:\\huluwa_clone\\tools\\frida-gadget.dll';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const pids=process.argv.slice(2).map(Number);
const ps=c=>cp.execFileSync('powershell.exe',['-NoProfile','-Command',c],{encoding:'utf8'}).trim();
(async()=>{
  for(const pid of pids){
    if(ps(`if(Get-Process -Id ${pid} -EA 0){'1'}else{'0'}`)!=='1'){continue}
    try{ await frida.injectLibraryFile(pid,GADGET,'frida_gadget_start',''); }catch(e){ console.log(`pid=${pid} ERR ${e.message}`); continue; }
    await sleep(2500);
    const info=ps(`try{$p=Get-Process -Id ${pid} -EA 0;if($p){$g=($p.Modules|?{$_.ModuleName -match 'gadget'}).Count;"alive=1 gadget=$g mods=$($p.Modules.Count)"}else{"alive=0"}}catch{"alive=? modunreadable"}`);
    console.log(`pid=${pid} -> ${info}`);
  }
  process.exit(0);
})().catch(e=>{console.log('FATAL '+e.message);process.exit(1)});
