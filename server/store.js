'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const digest=token=>createHash('sha256').update(token).digest('hex');

// One process owns a save directory. Swap one room at a time, never persist live sockets.
function saves(directory){
 const file=code=>path.join(directory,code+'.json');
 let ok=true;
 if(directory)fs.mkdirSync(directory,{recursive:true,mode:0o700});
 function failed(e){
  if(ok)console.error('تعذّر حفظ أو استعادة قعدة',e.code||'invalid snapshot');
  ok=false;
 }
 return {
  healthy:()=>ok,
  save(room){
   if(!directory)return;
   const players=room.players.map(({id,name,avatar,piece,auto,secret})=>({id,name,avatar,piece,auto,secret}));
   const {code,rules,messages,game,updated}=room;
   const data=JSON.stringify({version:1,code,rules,messages,game,updated,players});
   const dst=file(code);
   try{
    fs.writeFileSync(dst+'.tmp',data,{mode:0o600});
    fs.renameSync(dst+'.tmp',dst);
   }catch(e){failed(e);}
  },
  drop(code){
   if(directory)try{fs.rmSync(file(code),{force:true});}catch(e){failed(e);}
  },
  read(maxAge,maxRooms){
   if(!directory)return [];
   const results=[];
   for(const entry of fs.readdirSync(directory)){
    if(!/^[A-Z2-9]{6}\.json$/.test(entry))continue;
    try{
     const r=JSON.parse(fs.readFileSync(path.join(directory,entry),'utf8'));
     if(r.version!==1||entry!==r.code+'.json'||!Array.isArray(r.players)||!r.players.length||
       !Number.isFinite(r.updated)||!Array.isArray(r.messages))throw Error();
     if(Date.now()-r.updated>maxAge||r.players.every(x=>x.auto)){this.drop(r.code);continue;}
     if(results.length<maxRooms)results.push(r);
    }catch(e){failed(e);}
   }
   return results;
  }
 };
}
module.exports={saves,digest};
