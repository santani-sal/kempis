'use strict';

// Retain the source pixel grid. A compact palette is used only when all pixels
// fit it, with exact alpha and a maximum colour error of eight units per channel.
function palettePixels(pixels,width,height,steps){
  const table=new Map(),colors=[],indices=new Uint8Array(width*height);
  const snap=n=>steps===256?n:Math.round(Math.round(n*(steps-1)/255)*255/(steps-1));
  for(let i=0;i<indices.length;i++){
    const p=i*4,r=snap(pixels[p]),g=snap(pixels[p+1]),b=snap(pixels[p+2]),a=pixels[p+3];
    const key=((r*256+g)*256+b)*256+a;
    let index=table.get(key);
    if(index===undefined){
      if(colors.length===256)return null;
      index=colors.length;colors.push([r,g,b,a]);table.set(key,index);
    }
    indices[i]=index;
  }
  const depth=colors.length<=2?1:colors.length<=4?2:colors.length<=16?4:8;
  const rowSize=1+Math.ceil(width*depth/8),rows=new Uint8Array(height*rowSize);
  for(let y=0;y<height;y++){
    for(let x=0;x<width;x++){
      const bit=x*depth;
      rows[y*rowSize+1+(bit>>3)]|=indices[y*width+x]<<(8-depth-(bit%8));
    }
  }
  return {colors,depth,packed:pako.deflate(rows,{level:9})};
}
function palettePng(pixels,width,height,steps){
  const palette=palettePixels(pixels,width,height,steps);
  if(!palette)return null;
  const {colors,depth,packed}=palette;
  function chunk(name,data){
    const out=new Uint8Array(12+data.length),view=new DataView(out.buffer);
    view.setUint32(0,data.length);out.set(new TextEncoder().encode(name),4);out.set(data,8);
    view.setUint32(out.length-4,crc32(out.subarray(4,-4)));
    return out;
  }
  const header=new Uint8Array(13),v=new DataView(header.buffer);
  v.setUint32(0,width);v.setUint32(4,height);header[8]=depth;header[9]=3;
  const parts=[Uint8Array.of(137,80,78,71,13,10,26,10),chunk('IHDR',header),
    chunk('PLTE',Uint8Array.from(colors.flatMap(c=>c.slice(0,3))))];
  if(colors.some(c=>c[3]!==255))parts.push(chunk('tRNS',Uint8Array.from(colors.map(c=>c[3]))));
  parts.push(chunk('IDAT',packed),chunk('IEND',new Uint8Array()));
  return new Blob(parts,{type:'image/png'});
}
function originalCanvas(bitmap){
  if(bitmap.width*bitmap.height>24_000_000)throw new FormatError('Gambar terlalu besar untuk diproses pada resolusi asli di browser. Coba format Arsip ZIP.');
  const canvas=new OffscreenCanvas(bitmap.width,bitmap.height);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(bitmap,0,0);
  return canvas;
}
function qualityPasses(profile){return [...new Set([.96,.92,.88,profile.quality])].filter(q=>q>=profile.quality);}
function documentPng(canvas,steps){
  const {width,height}=canvas;
  const pixels=canvas.getContext('2d').getImageData(0,0,width,height).data;
  return palettePng(pixels,width,height,steps);
}
async function bestImage(file,kind,profile,limit){
  const bitmap=await openBitmap(file);
  let canvas;
  try{
    if(bitmap.width*bitmap.height>24_000_000)throw new TargetMiss(limit,file.size,'Resolusi asli terlalu besar untuk pengodean di browser.');
    canvas=originalCanvas(bitmap);
  }finally{bitmap.close();}
  let best=file;
  const keep=blob=>{if(blob && blob.size<best.size)best=blob;};
  // Try a lossless or tightly bounded palette before photographic encoding.
  let pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
  for(const steps of [256,64,32,16]){
    keep(palettePng(pixels,canvas.width,canvas.height,steps));
    if(best.size<=limit)return best;
  }
  pixels=null;
  for(const quality of qualityPasses(profile)){
    for(const mime of kind==='jpg'?['image/jpeg','image/webp']:['image/webp']){
      keep(await canvas.convertToBlob({type:mime,quality}));
      if(best.size<=limit)return best;
    }
  }
  if(best===file)throw new TargetMiss(limit,best.size,'Resolusi asli dan batas kualitas dipertahankan.');
  return best;
}
