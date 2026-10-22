const path=require('path');
const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
const GADGET='D:\\huluwa_clone\\tools\\frida-gadget.dll';
(async()=>{
  const d=await frida.getLocalDevice();
  console.log('injectLibraryFile type=', typeof frida.injectLibraryFile);
  const np=require('child_process').spawn('notepad.exe',[],{detached:true,stdio:'ignore'});
  await new Promise(r=>setTimeout(r,2500));
  const pid=np.pid;
  console.log('notepad pid=',pid);
  await new Promise((resolve)=>{
    frida.injectLibraryFile(pid, GADGET, 'frida_agent_main', (err)=>{
      console.log('injectLibraryFile ->', err? ('ERR '+err.message) : 'OK');
      resolve();
    });
  });
  await new Promise(r=>setTimeout(r,4000));
  const proof='D:\\huluwa_clone\\logs\\gadget-proof.txt';
  const fs=require('fs');
  console.log('proof exists=', fs.existsSync(proof), fs.existsSync(proof)? JSON.stringify(fs.readFileSync(proof,'utf8')) : '');
  require('child_process').execSync('taskkill /F /PID '+pid,{stdio:'ignore'});
  process.exit(0);
})().catch(e=>{console.log('FATAL '+e.message);process.exit(1)});
