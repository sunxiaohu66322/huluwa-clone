const path=require('path'), cp=require('child_process');
const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
const GADGET='D:\\huluwa_clone\\tools\\frida-gadget.dll';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sh=c=>cp.execSync(`powershell -NoProfile -Command "${c}"`,{encoding:'utf8'}).trim();
(async()=>{
  // 所有 type 为空的 WeChatAppEx（宿主进程）—— 从命令行提取
  const out = sh(`Get-CimInstance Win32_Process -Filter "Name='WeChatAppEx.exe'" | ?{ $_.CommandLine -notmatch '--type=' } | %{ $_.ProcessId }`);
  const pids = out.split(/\s+/).filter(Boolean).map(Number);
  console.log('宿主进程(无 --type):', pids.join(','));
  for (const pid of pids.slice(0,5)) {
    const before = sh(`if(Get-Process -Id ${pid} -EA 0){'1'}else{'0'}`);
    if (before!=='1') continue;
    try { await frida.injectLibraryFile(pid, GADGET, 'frida_gadget_start', ''); } catch(e){ console.log(`pid=${pid} inject ERR ${e.message}`); continue; }
    await sleep(2500);
    const info = sh(`try{$p=Get-Process -Id ${pid} -EA 0; if($p){ $g=($p.Modules|?{$_.ModuleName -match 'gadget'}).Count; "alive=1 gadget=$g mods=$($p.Modules.Count)" } else { "alive=0" }}catch{ "alive=? err" }`);
    console.log(`pid=${pid} -> ${info}`);
  }
  process.exit(0);
})().catch(e=>{console.log('FATAL '+e.message);process.exit(1)});
