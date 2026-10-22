const fs=require('fs'),crypto=require('crypto');
const st=JSON.parse(fs.readFileSync(__dirname+'\\state_full.json','utf8'));
const key=Buffer.from(st.scriptKey,'hex');
console.log('key len=',key.length,'scripts=',Object.keys(st.scripts||{}).length);
const dec=(s)=>{
  const b64=String(s).replace(/^ENC1:/,'');
  const buf=Buffer.from(b64,'base64');
  const tries=[];
  // GCM: iv=first12 tag=last16
  try{ const iv=buf.subarray(0,12),tag=buf.subarray(buf.length-16),ct=buf.subarray(12,buf.length-16);
    const d=crypto.createDecipheriv('aes-256-gcm',key,iv); d.setAuthTag(tag);
    tries.push(['gcm',Buffer.concat([d.update(ct),d.final()]).toString('utf8')]);
  }catch(e){}
  // CBC: iv=first16
  try{ const iv=buf.subarray(0,16),ct=buf.subarray(16);
    const d=crypto.createDecipheriv('aes-256-cbc',key,iv);
    tries.push(['cbc',Buffer.concat([d.update(ct),d.final()]).toString('utf8')]);
  }catch(e){}
  // CTR
  try{ const iv=buf.subarray(0,16),ct=buf.subarray(16);
    const d=crypto.createDecipheriv('aes-256-ctr',key,iv);
    tries.push(['ctr',Buffer.concat([d.update(ct),d.final()]).toString('utf8')]);
  }catch(e){}
  return tries;
};
const out={};
for(const [name,enc] of Object.entries(st.scripts||{})){
  const r=dec(enc);
  if(r.length){ out[name]=r[0][1]; console.log('OK',name,'via',r[0][0],'len',r[0][1].length); }
  else { out[name]=null; console.log('FAIL',name,'len',String(enc).length); }
}
fs.writeFileSync(__dirname+'\\scripts_plain.js.json',JSON.stringify(out,null,2),'utf8');
const first=Object.values(out).find(v=>v);
if(first) console.log('\n--- sample ---\n'+first.slice(0,400));
