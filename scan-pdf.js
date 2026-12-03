'use strict';

// Mixed raster content for scans on light paper. The stencil uses one bit at
// every source pixel. Continuous foreground/background colours use smaller planes.
function scanPaper(rgba,width,height){
  if(width*height<650000 || Math.min(width,height)<550)return null;
  const hist=new Uint32Array(4096);
  let samples=0,largest=0,modal=0;
  for(let y=3;y<height;y+=11){
    for(let x=3;x<width;x+=13){
      const p=(y*width+x)*4;
      const bin=(rgba[p]>>4)*256+(rgba[p+1]>>4)*16+(rgba[p+2]>>4);
      const count=++hist[bin];
      if(count>largest){largest=count;modal=bin;}
      samples++;
    }
  }
  const paper=[(modal>>8)*16+8,((modal>>4)&15)*16+8,(modal&15)*16+8].map(v=>v===248?255:v);
  if(Math.min(...paper)<155 || largest<samples*.24)return null;
  let near=0,ink=0;
  for(let bin=0;bin<hist.length;bin++){
    const rgb=[(bin>>8)*16+8,((bin>>4)&15)*16+8,(bin&15)*16+8];
    if(Math.max(...rgb.map((v,i)=>Math.abs(v-paper[i])))<=27)near+=hist[bin];
    if(rgb.every((v,i)=>v<paper[i]-45))ink+=hist[bin];
  }
  return near>=samples*.72 && ink>=samples*.001?paper:null;
}
function scanPlanes(rgba,width,height,block,paper){
  const cols=Math.ceil(width/block),rows=Math.ceil(height/block),tiles=cols*rows;
  const tx=Uint32Array.from({length:width},(_,x)=>Math.floor(x*cols/width));
  const ty=Uint32Array.from({length:height},(_,y)=>Math.floor(y*rows/height)*cols);
  const low=new Uint8Array(tiles).fill(255),high=new Uint8Array(tiles);
  const luminosity=new Uint8Array(width*height);
  for(let y=0;y<height;y++){
    for(let x=0;x<width;x++){
      const i=y*width+x,p=i*4,t=ty[y]+tx[x];
      const v=(61*rgba[p]+149*rgba[p+1]+46*rgba[p+2]+128)>>8;
      luminosity[i]=v;
      if(v<low[t])low[t]=v;
      if(v>high[t])high[t]=v;
    }
  }
  const threshold=new Uint8Array(tiles);
  for(let y=0;y<rows;y++){
    for(let x=0;x<cols;x++){
      let min=255,max=0;
      for(let yy=Math.max(0,y-1);yy<=Math.min(rows-1,y+1);yy++){
        for(let xx=Math.max(0,x-1);xx<=Math.min(cols-1,x+1);xx++){
          const t=yy*cols+xx;min=Math.min(min,low[t]);max=Math.max(max,high[t]);
        }
      }
      threshold[y*cols+x]=Math.max(0,max-Math.max(20,(max-min)*.43));
    }
  }
  const stride=Math.ceil(width/8),mask=new Uint8Array(height*stride);
  const sums=[new Uint32Array(tiles*4),new Uint32Array(tiles*4)];
  for(let y=0;y<height;y++){
    for(let x=0;x<width;x++){
      const i=y*width+x,t=ty[y]+tx[x],p=i*4;
      const ink=luminosity[i]<threshold[t];
      if(ink)mask[y*stride+(x>>3)]|=128>>(x&7);
      const plane=sums[ink?1:0],offset=t*4;
      plane[offset]+=rgba[p];plane[offset+1]+=rgba[p+1];plane[offset+2]+=rgba[p+2];plane[offset+3]++;
    }
  }
  function plane(sums,empty){
    const data=new Uint8ClampedArray(tiles*4);
    for(let t=0;t<tiles;t++){
      const p=t*4;let count=sums[p+3],r=sums[p],g=sums[p+1],b=sums[p+2];
      if(!count){
        // Extend colours into unused pixels so smoothing does not create dark
        // halos in paper or pale fringes around coloured ink.
        const x=t%cols,y=Math.floor(t/cols);
        for(let yy=Math.max(0,y-2);yy<=Math.min(rows-1,y+2);yy++){
          for(let xx=Math.max(0,x-2);xx<=Math.min(cols-1,x+2);xx++){
            const j=(yy*cols+xx)*4;r+=sums[j];g+=sums[j+1];b+=sums[j+2];count+=sums[j+3];
          }
        }
      }
      data[p]=count?r/count:empty[0];data[p+1]=count?g/count:empty[1];data[p+2]=count?b/count:empty[2];data[p+3]=255;
    }
    return data;
  }
  return {cols,rows,mask,background:plane(sums[0],paper),foreground:plane(sums[1],[60,60,60])};
}
async function scanColorBytes(pixels,width,height,quality){
  const canvas=new OffscreenCanvas(width,height);
  try{
    canvas.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
    const blob=await canvas.convertToBlob({type:'image/jpeg',quality});
    if(blob.type!=='image/jpeg')throw Error('JPEG unavailable');
    return new Uint8Array(await blob.arrayBuffer());
  }finally{canvas.width=1;canvas.height=1;}
}
async function scanMaskBytes(mask){
  if(typeof CompressionStream==='undefined')return pako.deflate(mask,{level:6});
  return new Uint8Array(await new Response(new Blob([mask]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
}
// Only replace images used exclusively as drawing resources. Image masks,
// thumbnails, tagged image-specific objects and other references must stay images.
function drawnImageRefs(context,objects,images){
  const {PDFDict,PDFArray,PDFRawStream,PDFRef,PDFName}=PDFLib;
  const wanted=new Set(images.map(img=>img.ref)),drawn=new Set(),blocked=new Set();
  const dicts=new Set(),arrays=new Set(),resources=new Set();
  function visit(value){
    if(value instanceof PDFRawStream)value=value.dict;
    if(value instanceof PDFArray && !arrays.has(value)){
      arrays.add(value);
      for(const item of value.asArray()){if(wanted.has(item))blocked.add(item);else visit(item);}
    }else if(value instanceof PDFDict && !dicts.has(value)){
      dicts.add(value);
      const group=value.lookup(PDFName.of('XObject'));
      if(group instanceof PDFDict)resources.add(group);
      for(const [,item] of value.entries())if(!(item instanceof PDFRef))visit(item);
    }
  }
  for(const [,value] of objects)visit(value);
  for(const dict of dicts){
    for(const [,value] of dict.entries())if(wanted.has(value))(resources.has(dict)?drawn:blocked).add(value);
  }
  for(const ref of blocked)drawn.delete(ref);
  return drawn;
}
async function compressScan(doc,img,profile){
  const key=PDFLib.PDFName.of;
  // Preserve masks, ICC profiles and semantic attributes with the original codec.
  if(String(img.source.rgbBase)!=='/DeviceRGB' ||
      img.dict.keys().some(k=>!['/Type','/Subtype','/Name','/Width','/Height','/BitsPerComponent','/ColorSpace','/Length','/Filter','/Interpolate'].includes(String(k))))return false;
  const width=Number(img.dict.lookup(key('Width'))),height=Number(img.dict.lookup(key('Height')));
  if(!Number.isInteger(width)||!Number.isInteger(height)||width*height>24e6||width*height<650000)return false;
  const bitmap=await openPdfImage(img.source);
  let canvas;
  try{
    if(bitmap.width!==width||bitmap.height!==height)return false;
    canvas=originalCanvas(bitmap);
  }finally{bitmap.close();}
  let pixels;
  try{pixels=canvas.getContext('2d').getImageData(0,0,width,height).data;}
  finally{canvas.width=1;canvas.height=1;}
  const paper=scanPaper(pixels,width,height);if(!paper)return false;
  const block=profile.quality>=.92?5:profile.quality>=.86?7:8;
  const {cols,rows,mask,background,foreground}=scanPlanes(pixels,width,height,block,paper);
  const maskData=faxMask(mask,width,height);
  const quality=Math.max(.88,profile.quality);
  const bg=await scanColorBytes(background,cols,rows,quality),fg=await scanColorBytes(foreground,cols,rows,quality);
  const patches=await repairScanInk(pixels,width,height,mask,bg,fg,paper);
  pixels=null;
  const total=maskData.length+bg.length+fg.length+1000+patches.reduce((sum,p)=>sum+p.bytes.length+250,0);
  if(total>=img.length)return false;
  const ctx=doc.context;
  const color={Type:'XObject',Subtype:'Image',ColorSpace:'DeviceRGB',Width:cols,Height:rows,BitsPerComponent:8,Filter:'DCTDecode',Interpolate:true};
  const mr=ctx.register(ctx.stream(maskData,{Type:'XObject',Subtype:'Image',ImageMask:true,Width:width,Height:height,BitsPerComponent:1,Decode:[1,0],Filter:'CCITTFaxDecode',DecodeParms:{K:-1,Columns:width,Rows:height,BlackIs1:true}}));
  const br=ctx.register(ctx.stream(bg,color)),fr=ctx.register(ctx.stream(fg,{...color,Mask:mr}));
  const resources={Paper:br,Ink:fr},commands=['q /Paper Do /Ink Do Q'];
  for(const [index,patch] of patches.entries()){
    const name='Detail'+index;
    const colorSpace=patch.colors?ctx.obj([key('Indexed'),key('DeviceRGB'),patch.colors.length-1,
      PDFLib.PDFHexString.of(patch.colors.flat().map(v=>v.toString(16).padStart(2,'0')).join(''))]):key('DeviceRGB');
    resources[name]=ctx.register(ctx.stream(patch.bytes,{Type:'XObject',Subtype:'Image',Width:patch.w,Height:patch.h,
      BitsPerComponent:8,ColorSpace:colorSpace,Mask:patch.colors?[0,0]:paper.flatMap(v=>[v,v]),Interpolate:false,Filter:'FlateDecode'}));
    const f=v=>v.toFixed(9);
    commands.push('q '+f(patch.w/width)+' 0 0 '+f(patch.h/height)+' '+f(patch.x/width)+' '+f(1-(patch.y+patch.h)/height)+' cm /'+name+' Do Q');
  }
  const form=ctx.stream(commands.join('\n'),{Type:'XObject',Subtype:'Form',BBox:[0,0,1,1],Resources:{XObject:resources}});
  ctx.assign(img.ref,form);img.length=total;return true;
}
