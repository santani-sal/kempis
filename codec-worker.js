'use strict';
importScripts('vendor/codecs.js');
importScripts('hd-image.js?v=5','fax-mask.js?v=7','ink-detail.js?v=7','scan-pdf.js?v=7');
const profiles = {
  light: { level: 2, quality: .92 },
  balanced: { level: 6, quality: .86 },
  max: { level: 9, quality: .82 }
};
const crcTable = Array.from({length:256}, (_, index) => {
  let value = index;
  for (let i=0;i<8;i++) value = (value & 1) ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}
function buildHeader(length, fields) {
  const result = new Uint8Array(length);
  const view = new DataView(result.buffer);
  for (const [offset,size,value] of fields) {
    if (size === 4) view.setUint32(offset,value,true);
    else view.setUint16(offset,value,true);
  }
  return result;
}
function uniqueName(raw, used) {
  const safe = raw.split(/[\\/]/).pop().replace(/[\u0000-\u001f<>:"|?*]/g,'_').replace(/^[. ]+|[. ]+$/g,'') || 'file';
  const split = safe.lastIndexOf('.');
  let name=safe, i=2;
  while(used.has(name.toLowerCase())) {
    name = (split > 0 ? safe.slice(0,split) : safe) + ' ('+(i++)+')' + (split > 0 ? safe.slice(split) : '');
  }
  used.add(name.toLowerCase());
  return name;
}
function packEntry(bytes, level) {
  const packed=level && bytes.length ? pako.deflateRaw(bytes,{level}) : null;
  const compressed=packed && packed.length<bytes.length;
  return {data:compressed?packed:bytes, method:compressed?8:0, size:bytes.length, crc:crc32(bytes)};
}
async function makeZip(entries,level) {
  const packed=[], used=new Set();
  for(const entry of entries){
    const bytes=new Uint8Array(await entry.blob.arrayBuffer());
    packed.push({...packEntry(bytes,level),name:uniqueName(entry.name,used),modified:entry.modified});
  }
  return writeZip(packed);
}
function writeZip(entries,mime='application/zip') {
  const pieces=[], catalog=[];
  const encoder=new TextEncoder();
  let offset=0,catalogSize=0;
  if(entries.length>65535)throw Error('Terlalu banyak file untuk satu ZIP.');
  for(const entry of entries){
    const {data,crc,method,size}=entry;
    const name=encoder.encode(entry.name);
    const date=new Date(entry.modified || Date.now());
    const stamp=(date.getHours()<<11)|(date.getMinutes()<<5)|(date.getSeconds()>>1);
    const day=((Math.min(2107,Math.max(1980,date.getFullYear()))-1980)<<9)|((date.getMonth()+1)<<5)|date.getDate();
    const values=[[0,2,20],[2,2,0x800],[4,2,method],[6,2,stamp],[8,2,day],[10,4,crc],[14,4,data.length],[18,4,size],[22,2,name.length]];
    const local=buildHeader(30,[[0,4,0x04034b50],...values.map(([o,s,v])=>[o+4,s,v])]);
    const central=buildHeader(46,[[0,4,0x02014b50],[4,2,20],...values.map(([o,s,v])=>[o+6,s,v]),[42,4,offset]]);
    pieces.push(local,name,data);
    catalog.push(central,name);
    offset+=local.length+name.length+data.length;
    catalogSize+=central.length+name.length;
    if(offset+catalogSize>0xffffffff) throw Error('Arsip terlalu besar. Bagi file menjadi beberapa antrean.');
  }
  const end=buildHeader(22,[[0,4,0x06054b50],[8,2,entries.length],[10,2,entries.length],[12,4,catalogSize],[16,4,offset]]);
  return new Blob([...pieces,...catalog,end],{type:mime});
}
function animated(bytes, kind) {
  const word=(i)=>String.fromCharCode(...bytes.subarray(i,i+4));
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(kind==='png') {
    for(let pos=8;pos+12<=bytes.length;) {
      const type=word(pos+4);
      if(type==='acTL') return true;
      if(type==='IDAT') return false;
      pos+=12+view.getUint32(pos);
    }
  } else if(kind==='webp') {
    for(let pos=12;pos+8<=bytes.length;) {
      const type=word(pos);
      if(type==='ANIM'||type==='ANMF'||(type==='VP8X' && (bytes[pos+8]&2)))return true;
      const n=view.getUint32(pos+4,true);
      pos+=8+n+(n%2);
    }
  }
  return false;
}
const MAX_OUTPUT_BYTES = 5_000_000;
function targetBytes(originalBytes) {
  return Math.min(Math.floor(originalBytes / 5), MAX_OUTPUT_BYTES);
}
class FormatError extends Error {}
class TargetMiss extends Error {
  constructor(limit, attempted, note='') {
    super('Target belum tercapai.');
    this.details = {limit, attempted, note};
  }
}
function verifyResult(result, originalBytes) {
  const limit = targetBytes(originalBytes);
  if (result.blob.size > limit) throw new TargetMiss(limit, result.blob.size, result.reason);
  return result;
}
async function openBitmap(blob, options){
  if(typeof OffscreenCanvas==='undefined'||typeof createImageBitmap==='undefined') throw Error('Browser ini belum mendukung kompresi gambar.');
  return createImageBitmap(blob, options);
}
function pdfImageInput(obj) {
  const {PDFName,PDFRawStream,decodePDFRawStream}=PDFLib;
  const dict=obj.dict, key=PDFName.of;
  const colorSpace=dict.lookup(key('ColorSpace'));
  let color=String(colorSpace),rgbBase=key('DeviceRGB');
  if(colorSpace instanceof PDFLib.PDFArray && String(colorSpace.get(0))==='/ICCBased'){
    const icc=colorSpace.lookup(1);
    if(!(icc instanceof PDFRawStream)||Number(icc.dict.lookup(key('N')))!==3||icc.dict.has(key('Range')))return null;
    color='/DeviceRGB';rgbBase=dict.get(key('ColorSpace'));
  }
  if(String(dict.get(key('Subtype')))!=='/Image' || !['/DeviceGray','/DeviceRGB'].includes(color) || String(dict.get(key('BitsPerComponent')))!=='8')return null;
  if(['F','Decode','SMask','Mask','ImageMask','DecodeParms','Alternates','SMaskInData'].some(k=>dict.has(key(k))))return null;
  const filter=dict.lookup(key('Filter'));
  const filters=(filter instanceof PDFLib.PDFArray?filter.asArray():[filter]).map(String);
  const codec=filters.pop();
  if(!['/DCTDecode','/FlateDecode'].includes(codec))return null;
  if(filters.length>1 || (filters.length && !['/ASCII85Decode','/ASCIIHexDecode'].includes(filters[0])))return null;
  let bytes=obj.getContents();
  if(filters.length){
    const wrapper=dict.clone();
    wrapper.set(key('Filter'),key(filters[0].slice(1)));
    bytes=decodePDFRawStream(PDFRawStream.of(wrapper,bytes)).decode();
  }
  if(codec==='/DCTDecode')return {jpeg:new Blob([bytes],{type:'image/jpeg'}),rgbBase};
  const width=Number(dict.lookup(key('Width'))),height=Number(dict.lookup(key('Height')));
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>12_000_000)return null;
  return {bytes,width,height,channels:color==='/DeviceGray'?1:3,rgbBase};
}
async function openPdfImage(source){
  if(source.jpeg)return openBitmap(source.jpeg,{imageOrientation:'none',colorSpaceConversion:'none'});
  const {width,height,channels,bytes}=source;
  const pixels=width*height;
  const raw=new Uint8Array(pixels*channels);
  const inflater=new pako.Inflate({chunkSize:32768});
  let length=0;
  inflater.onData=chunk=>{
    if(length+chunk.length>raw.length)throw Error('Invalid image length');
    raw.set(chunk,length);length+=chunk.length;
  };
  inflater.push(bytes,true);
  if(inflater.err||length!==raw.length)throw Error('Invalid image stream');
  const image=new ImageData(width,height);
  for(let i=0;i<pixels;i++){
    const idx=i*channels;
    image.data[4*i]=raw[idx];
    image.data[4*i+1]=raw[idx+(channels===3?1:0)];
    image.data[4*i+2]=raw[idx+channels-1];
    image.data[4*i+3]=255;
  }
  return createImageBitmap(image);
}
async function optimizePDF(file,profile,limit) {
  const {PDFDocument,PDFName,PDFNumber,PDFRawStream,PDFDict}=PDFLib;
  const key=PDFName.of;
  const doc=await PDFDocument.load(await file.arrayBuffer(),{updateMetadata:false,throwOnInvalidObject:true});
  if(!doc.getPageCount())throw new FormatError('PDF tidak memiliki halaman yang bisa dibaca. Periksa file aslinya.');
  const objects=doc.context.enumerateIndirectObjects();
  for(const [,obj] of objects) {
    if(obj instanceof PDFDict && (obj.has(key('ByteRange')) || String(obj.get(key('Type')))==='/Sig')) throw new TargetMiss(limit,file.size,'Tanda tangan digital dipertahankan. Coba format Arsip ZIP.');
  }
  const save=async()=>new Blob([await doc.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false})],{type:'application/pdf'});
  const images=[];
  for(const [ref,obj] of objects) {
    if(!(obj instanceof PDFRawStream))continue;
    const dict=obj.dict, bytes=obj.getContents();
    if(!bytes.length||dict.has(key('F'))||String(dict.get(key('Type')))==='/XRef') continue;
    if(!dict.has(key('Filter')) && !dict.has(key('DecodeParms')) && bytes.length>48) {
      const data=pako.deflate(bytes,{level:9});
      if(data.length+25<bytes.length){const d=dict.clone();d.set(key('Filter'),key('FlateDecode'));doc.context.assign(ref,PDFRawStream.of(d,data));}
    } else if(bytes.length>512) {
      try{
        const source=pdfImageInput(obj);
        if(source)images.push({ref,dict,source,length:bytes.length});
      } catch { /* Preserve unsupported image encodings. */ }
    }
  }
  let best=await save();
  if(best.size>limit && images.length && typeof OffscreenCanvas!=='undefined'){
    const drawn=drawnImageRefs(doc.context,objects,images);
    const regular=qualityPasses(profile);
    const passes=images.length>=4?['scan',...regular]:[...regular,'scan'];
    for(const pass of passes){
      let changed=false;
      for(const img of images){
        if(img.skip)continue;
        if(pass==='scan'){
          if(drawn.has(img.ref)){
            try{if(await compressScan(doc,img,profile)){img.skip=true;changed=true;}}catch{ /* Keep the original or try the regular image codec. */ }
          }
          continue;
        }
        let bitmap;
        try{
          bitmap=await openPdfImage(img.source);
          const canvas=originalCanvas(bitmap);
          const {width,height}=canvas;
          const steps=pass>=.96?256:pass>=.92?64:pass>=.88?32:16;
          const pixels=canvas.getContext('2d').getImageData(0,0,width,height).data;
          const palette=palettePixels(pixels,width,height,steps);
          const d=img.dict.clone();
          let data,effectiveSize;
          if(palette && steps!==256){
            const snap=Uint8Array.from({length:256},(_,i)=>Math.round(Math.round(i*(steps-1)/255)*255/(steps-1)));
            const predicted=pixels.map(value=>snap[value]);
            if(lostInk(pixels,predicted,width,height,0,height,0))continue;
          }
          if(palette){
            // PDF uses the same packed palette rows and PNG row predictor.
            const {colors,depth,packed}=palette;
            effectiveSize=packed.length+colors.length*6+160;
            if(effectiveSize<img.length){
              const hex=colors.flatMap(c=>c.slice(0,3)).map(n=>n.toString(16).padStart(2,'0')).join('');
              d.set(key('ColorSpace'),doc.context.obj([key('Indexed'),img.source.rgbBase,colors.length-1,PDFLib.PDFHexString.of(hex)]));
              d.set(key('BitsPerComponent'),PDFNumber.of(depth));
              d.set(key('DecodeParms'),doc.context.obj({Predictor:15,Colors:1,BitsPerComponent:depth,Columns:width}));
              d.set(key('Filter'),key('FlateDecode'));data=packed;
            }
          }
          if(!data){
            const jpeg=await canvas.convertToBlob({type:'image/jpeg',quality:pass});
            if(jpeg.type!=='image/jpeg'||jpeg.size>=img.length)continue;
            const decoded=await candidatePixels(jpeg,width,height);
            if(lostInk(pixels,decoded,width,height,0,height,0))continue;
            data=new Uint8Array(await jpeg.arrayBuffer());effectiveSize=data.length;
            d.set(key('ColorSpace'),img.source.rgbBase);d.set(key('Filter'),key('DCTDecode'));
          }
          d.set(key('Width'),PDFNumber.of(width));d.set(key('Height'),PDFNumber.of(height));
          doc.context.assign(img.ref,PDFRawStream.of(d,data));
          img.length=effectiveSize;changed=true;
        } catch {img.skip=true;} finally {bitmap?.close();}
      }
      if(changed){const result=await save();if(result.size<best.size)best=result;}
      if(best.size<=limit)break;
    }
  }
  return best;
}
async function zipToTarget(entries, firstLevel, originalBytes) {
  const limit=targetBytes(originalBytes);
  let blob=await makeZip(entries,firstLevel);
  if(blob.size>limit && firstLevel!==9) {
    const smaller=await makeZip(entries,9);
    if(smaller.size<blob.size)blob=smaller;
  }
  return {blob,name:'Kempis-arsip.zip',note:'Arsip ZIP',reason:'ZIP mempertahankan isi file.'};
}
async function compressFile(file,profile) {
  if(!file.size)throw new FormatError('File kosong (0 byte). Pilih file yang memiliki isi.');
  const bytes=new Uint8Array(await file.slice(0,1024).arrayBuffer());
  const head=String.fromCharCode(...bytes);
  const kind=head.startsWith('BM') && bytes[14]>=12 ? 'bmp' : bytes[0]===255 && bytes[1]===216 && bytes[2]===255 ? 'jpg' : head.startsWith('\x89PNG\r\n\x1a\n') ? 'png' : head.startsWith('RIFF') && head.slice(8,12)==='WEBP' ? 'webp' : '';
  const stem=file.name.replace(/\.[^.]+$/,'')||'file', limit=targetBytes(file.size);
  const officeExt=/\.(docx|xlsx|pptx|odt|ods|odp)$/i.exec(file.name)?.[1].toLowerCase();
  if(officeExt){
    if(!globalThis.KempisOffice)importScripts('vendor/office-codecs.js','office-worker.js?v=5');
    return KempisOffice.compress(file,officeExt,profile,limit);
  }
  const ext=file.name.split('.').pop().toLowerCase();
  const pdfNamed=ext==='pdf' || file.type==='application/pdf';
  const pdfHeader=/%PDF-[0-9]\.[0-9](?:[\x00-\x20%]|$)/;
  // An explicitly named PDF may have a short preamble. A mention in a text
  // document is ordinary content and must survive the lossless ZIP path.
  const headerAt=head.search(pdfHeader);
  const textFile=/^(txt|csv|tsv|json|md|log|xml|yaml|yml|html|css|js)$/.test(ext);
  if(pdfNamed && headerAt<0)throw new FormatError('File berlabel PDF tetapi header PDF tidak ditemukan. Periksa ekstensi atau ekspor ulang.');
  if(headerAt>=0 && (pdfNamed || (!textFile && head.slice(0,headerAt).trim()===''))) {
    try {
      const blob=await optimizePDF(file,profile,limit);
      return {blob,name:stem+'-kempis.pdf',reason:'Coba format Arsip ZIP jika penerima menerima ZIP.'};
    } catch(error) {
      if(error instanceof FormatError || error instanceof TargetMiss || /encrypt|password/i.test(String(error.message)))throw error;
      throw new FormatError('Isi PDF tidak bisa dibaca. Periksa file asli atau ekspor ulang sebagai PDF.');
    }
  }
  if(kind) {
    if((kind==='png'||kind==='webp') && animated(new Uint8Array(await file.arrayBuffer()),kind))throw new TargetMiss(limit,file.size,'Animasi dipertahankan. Coba format Arsip ZIP.');
    let blob;
    try {
      blob=await bestImage(file,kind,profile,limit);
    } catch(error) {
      if(error.name==='InvalidStateError' || error.name==='EncodingError'){
        throw new FormatError('Data gambar tidak bisa dibaca. Buka file asli atau ekspor ulang gambarnya.');
      }
      throw error;
    }
    const ext={'image/jpeg':'jpg','image/webp':'webp','image/png':'png'}[blob.type];
    if(!ext)throw Error('Format hasil gambar tidak didukung browser.');
    return {blob,name:stem+'-kempis.'+ext,note:'Resolusi asli dipertahankan · '+ext.toUpperCase()};
  }
  if(/^(jpe?g|png|webp|bmp)$/.test(ext))throw new FormatError('Isi file tidak sesuai dengan format gambar yang dipilih. Periksa ekstensi atau ekspor ulang.');
  const output=await zipToTarget([{blob:file,name:file.name,modified:file.lastModified}],profile.level,file.size);
  output.name=file.name+'.zip';
  return output;
}
// Offer a ZIP of the original only when the native format misses the target.
async function fileForDownload(file,profile) {
  let primary;
  try {
    primary=await compressFile(file,profile);
    return verifyResult(primary,file.size);
  } catch(error) {
    if(!(error instanceof TargetMiss) || primary?.blob.type==='application/zip')throw error;
    const zip=await zipToTarget([{name:file.name,blob:file,modified:file.lastModified}],9,file.size);
    if(zip.blob.size>targetBytes(file.size)){
      const attempted=Math.min(error.details.attempted,zip.blob.size);
      throw new TargetMiss(targetBytes(file.size),attempted,'Resolusi dan detail dijaga. Ukuran tersebut masih di atas batas unduhan.');
    }
    return verifyResult({...zip,name:file.name+'.zip',note:'ZIP berisi file asli. Hasil dalam format asli belum mencapai target.'},file.size);
  }
}
self.onmessage=async({data})=>{
  const {id,action,level='balanced'}=data;
  try {
    const profile=profiles[level]||profiles.balanced;
    const before=action==='file' ? data.file.size : data.entries.reduce((sum,e)=>sum+(action==='bundle'?e.originalBytes:e.blob.size),0);
    if(!Number.isSafeInteger(before)||before<0)throw Error('Ukuran sumber tidak valid.');
    const candidate=action==='file' ? await fileForDownload(data.file,profile) : await zipToTarget(data.entries,action==='bundle'?0:profile.level,before);
    self.postMessage({id,result:verifyResult(candidate,before)});
  } catch(e) {
    const msg=String(e.message||e);
    self.postMessage({id,miss:e instanceof TargetMiss?e.details:undefined,error:e instanceof TargetMiss||e instanceof FormatError?msg:/encrypt|password/i.test(msg) ? 'PDF terkunci. Buka proteksinya terlebih dahulu atau pilih Arsip ZIP.' : /Browser ini|Arsip terlalu|Terlalu banyak|tidak didukung/.test(msg) ? msg : 'File gagal diproses. Periksa file atau coba format Arsip ZIP.'});
  }
};
