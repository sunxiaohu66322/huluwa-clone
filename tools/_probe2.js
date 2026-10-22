const path=require('path'); const RT=process.env.APPDATA+'\\huluwa\\driver-runtime';
const frida=require(path.join(RT,'node_modules','frida'));
(async()=>{
  const d=await frida.getLocalDevice();
  console.log('proto:', Object.getOwnPropertyNames(Object.getPrototypeOf(d)).join(','));
  console.log('own :', Object.getOwnPropertyNames(d).join(','));
  console.log('typeof on=', typeof d.on, ' typeof connect=', typeof d.connect, ' typeof emit=', typeof d.emit);
  for(const k of Object.getOwnPropertyNames(d)){
    const v=d[k];
    if(v && typeof v==='object' && typeof v.connect==='function') console.log('SIGNAL:', k);
  }
  for(const k of Object.getOwnPropertyNames(Object.getPrototypeOf(d))){
    const v=d[k];
    if(v && typeof v==='object' && typeof v.connect==='function') console.log('SIGNAL(proto):', k);
  }
})().catch(e=>console.log('ERR '+e.message));
