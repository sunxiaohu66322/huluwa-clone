const path=require('path'); const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
(async()=>{
  const d=await frida.getLocalDevice();
  console.log('frida version=', frida.version);
  const proto=Object.getOwnPropertyNames(Object.getPrototypeOf(d));
  console.log('Device methods:', proto.filter(n=>/spawn|gating|attach|resume/i.test(n)).join(','));
  console.log('has enableSpawnGating:', typeof d.enableSpawnGating);
})().catch(e=>console.log('ERR '+e.message));
