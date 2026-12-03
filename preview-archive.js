'use strict';
importScripts('codec-worker.js?v=7','vendor/office-codecs.js','office-worker.js?v=5');
let entries;
self.onmessage=async({data})=>{
  const {id,blob,name}=data;
  try{
    if(blob){
      const dir=new OfficeZipDirectory({decodeFileName:b=>new TextDecoder().decode(b)});
      dir.load(new Uint8Array(await blob.arrayBuffer()));
      entries=new Map();
      if(dir.files.length>18000)throw Error('Terlalu banyak entri untuk pratinjau.');
      for(const f of dir.files)if(!f.dir)entries.set(f.fileNameStr,f);
      self.postMessage({id,result:[...entries.keys()]});
    }else{
      const f=entries.get(name);
      if(!f || f.uncompressedSize>(data.xml?8_000_000:40_000_000))throw Error('Bagian file ini terlalu besar untuk pratinjau.');
      const bytes=KempisOffice.readPart(f);
      const result=data.xml?KempisOffice.decodeText(bytes):new Blob([bytes]);
      self.postMessage({id,result});
    }
  }catch(e){self.postMessage({id,error:e.message||'Arsip tidak dapat dibaca.'});}
};
