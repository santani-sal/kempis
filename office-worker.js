'use strict';
globalThis.KempisOffice=(()=>{
  const office='application/vnd.openxmlformats-officedocument.';
  const odf='application/vnd.oasis.opendocument.';
  const formats={
    docx:{type:office+'wordprocessingml.document',root:'document',folder:'word'},
    xlsx:{type:office+'spreadsheetml.sheet',root:'workbook',folder:'xl'},
    pptx:{type:office+'presentationml.presentation',root:'presentation',folder:'ppt'},
    odt:{type:odf+'text',body:'text'},
    ods:{type:odf+'spreadsheet',body:'spreadsheet'},
    odp:{type:odf+'presentation',body:'presentation'}
  };
  const invalid=()=>new FormatError('Struktur dokumen tidak sesuai dengan formatnya. Periksa file asli atau ekspor ulang.');
  const textDecoder=new TextDecoder('utf-8',{fatal:true});
  function readPart(entry){
    const {uncompressedSize:size,compressedContent:data,crc32:checksum}=entry.decompressed;
    let raw=data;
    if(entry.compressionMethod==='\x08\x00'){
      raw=new Uint8Array(size);
      const inflate=new pako.Inflate({raw:true,chunkSize:32768});
      let used=0;
      inflate.onData=chunk=>{
        if(used+chunk.length>size)throw invalid();
        raw.set(chunk,used);used+=chunk.length;
      };
      inflate.push(data,true);
      if(inflate.err || !inflate.ended || used!==size)throw invalid();
    }
    if(raw.length!==size || crc32(raw)!==(checksum>>>0))throw invalid();
    return raw;
  }
  function decodeText(data){
    if(data[0]===255&&data[1]===254)return new TextDecoder('utf-16le').decode(data);
    if(data[0]===254&&data[1]===255)return new TextDecoder('utf-16be').decode(data);
    return textDecoder.decode(data);
  }
  function scanXML(data,visit){
    const parser=OfficeSax.parser(true,{xmlns:true});
    let first=true;
    parser.ondoctype=()=>{throw invalid();};
    parser.onopentag=node=>{visit(node,first);first=false;};
    parser.write(decodeText(data)).close();
    if(first)throw invalid();
  }
  function getData(files,name){
    const f=files.get(name);
    if(!f)throw invalid();
    return readPart(f);
  }
  function requireRoot(node,name){
    if(node.local!==name)throw invalid();
  }
  function validatePackage(files,format){
    if([...files.keys()].some(n=>/^(_xmlsignatures\/|META-INF\/.*signatures\.xml$)/i.test(n))){
      throw new FormatError('Dokumen bertanda tangan digital. Pilih Arsip ZIP untuk mempertahankan tanda tangan.');
    }
    if(format.body){
      if(decodeText(getData(files,'mimetype'))!==format.type)throw invalid();
      scanXML(getData(files,'META-INF/manifest.xml'),(n,first)=>{
        if(first)requireRoot(n,'manifest');
        if(n.local==='encryption-data')throw new FormatError('Dokumen terkunci. Buka proteksinya untuk menggunakan mode Otomatis.');
      });
      let bodyFound=false;
      scanXML(getData(files,'content.xml'),(n,first)=>{
        if(first)requireRoot(n,'document-content');
        if(n.local===format.body && n.uri==='urn:oasis:names:tc:opendocument:xmlns:office:1.0')bodyFound=true;
      });
      if(!bodyFound)throw invalid();
      return;
    }
    let main;
    scanXML(getData(files,'_rels/.rels'),(n,first)=>{
      if(first)requireRoot(n,'Relationships');
      const a=n.attributes;
      if(n.local==='Relationship' && a.Type?.value.endsWith('/officeDocument') && a.TargetMode?.value!=='External'){
        if(main)throw invalid();
        main=a.Target?.value.replace(/^\/?(?:\.\/)?/,'');
      }
    });
    if(!main)throw invalid();
    let contentType;
    scanXML(getData(files,'[Content_Types].xml'),(n,first)=>{
      if(first)requireRoot(n,'Types');
      if(n.attributes.PartName?.value==='/'+main)contentType=n.attributes.ContentType?.value;
      if(n.attributes.ContentType?.value.includes('digital-signature'))throw new FormatError('Dokumen bertanda tangan digital. Pilih Arsip ZIP.');
    });
    if(contentType!==format.type+'.main+xml')throw invalid();
    scanXML(getData(files,main),(n,first)=>{if(first)requireRoot(n,format.root);});
  }
  function openPackage(bytes,format){
    try{
      if(bytes[0]===0xd0 && bytes[1]===0xcf)throw new FormatError('Dokumen terkunci atau memakai format Office lama. Ekspor ulang ke format modern untuk menggunakan mode Otomatis.');
      const directory=new OfficeZipDirectory({decodeFileName:data=>textDecoder.decode(data)});
      directory.load(bytes);
      const files=new Map();
      let total=0;
      for(const entry of directory.files){
        const name=entry.fileNameStr;
        if(entry.dir)continue;
        if(!name || name.includes('\\') || name.split('/').some(part=>!part||part==='.'||part==='..') || files.has(name))throw invalid();
        const size=entry.uncompressedSize;
        if(!Number.isSafeInteger(size)||size<0)throw invalid();
        total+=size;
        if(size>110_000_000||total>250_000_000||files.size>=18000)throw new FormatError('Dokumen terlalu besar setelah dibuka di browser. Pisahkan isinya menjadi beberapa file.');
        files.set(name,entry);
      }
      validatePackage(files,format);
      return files;
    }catch(e){
      if(e instanceof FormatError)throw e;
      throw invalid();
    }
  }
  function imageType(path,bytes,format){
    const folder=format.folder?format.folder+'/media/':'Pictures/';
    if(!path.startsWith(folder))return '';
    if(/\.jpe?g$/i.test(path)&&bytes[0]===255&&bytes[1]===216)return 'image/jpeg';
    if(/\.png$/i.test(path)&&bytes[0]===137&&bytes[1]===80&&!animated(bytes,'png'))return 'image/png';
    return '';
  }
  async function compress(file,ext,profile,limit){
    const format=formats[ext];
    const files=openPackage(new Uint8Array(await file.arrayBuffer()),format);
    const entries=[],images=[];
    for(const [name,source] of files){
      const bytes=readPart(source);
      const mime=imageType(name,bytes,format);
      const part={...packEntry(bytes,name==='mimetype'?0:9),name,modified:source.date};
      if(name==='mimetype')entries.unshift(part);else entries.push(part);
      if(mime && bytes.length>1024)images.push({part,mime,original:new Blob([bytes],{type:mime})});
    }
    let best=writeZip(entries,format.type);
    const passes=qualityPasses(profile);
    for(const pass of passes){
      if(best.size<=limit||!images.length)break;
      let changed=false;
      for(const image of images){
        if(image.skip)continue;
        let bitmap;
        try{
          bitmap=await openBitmap(image.original);
          const canvas=originalCanvas(bitmap);
          const steps=pass>=.96?256:pass>=.92?64:pass>=.88?32:16;
          const candidate=image.mime==='image/png'
            ? documentPng(canvas,steps) || await canvas.convertToBlob({type:'image/png'})
            : await canvas.convertToBlob({type:image.mime,quality:pass});
          if(candidate.type!==image.mime)continue;
          const packed=packEntry(new Uint8Array(await candidate.arrayBuffer()),6);
          if(packed.data.length>=image.part.data.length)continue;
          Object.assign(image.part,packed);changed=true;
        }catch{image.skip=true;}finally{bitmap?.close();}
      }
      if(changed)best=writeZip(entries,format.type);
    }
    const stem=file.name.slice(0,-ext.length-1)||'dokumen';
    return {blob:best,name:stem+'-kempis.'+ext,note:'Hasil '+ext.toUpperCase(),reason:images.length?'Target belum tercapai setelah gambar dioptimalkan.':'Dokumen sudah padat atau tidak memiliki gambar JPEG/PNG yang dapat diperkecil.'};
  }
  return {compress,readPart,decodeText};
})();
