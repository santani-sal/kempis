'use strict';

// Look for a narrow local ridge or trough with light on both sides (or the
// reverse). Test the RGB channels independently so blue/red ink on tinted
// paper is visible even when the two colors have nearly identical luminance.
function lostInk(source,decoded,width,height,from,to,decodedTop,onLoss,protectedInk){
  const directions=[[1,0],[0,1],[1,1],[1,-1]];
  for(let y=from;y<to;y++)for(let x=0;x<width;x++){
    const p=(y*width+x)*4,q=p-decodedTop*width*4;
    let lost=false;
    for(let channel=0;channel<3&&!lost;channel++){
      const a=source[p+channel],b=decoded[q+channel],error=b-a;
      if(Math.abs(error)<7)continue;
      const sign=error>0?1:-1;
      for(const distance of [2,4]){
        for(const [dx,dy] of directions){
          const xx=dx*distance,yy=dy*distance;
          if(x<xx||x+xx>=width||y<Math.abs(yy)||y+Math.abs(yy)>=height)continue;
          const offset=(yy*width+xx)*4;
          const strength=Math.min(sign*(source[p+offset+channel]-a),sign*(source[p-offset+channel]-a));
          if(strength<12)continue;
          let center=b;
          if(x>0&&x+1<width&&y>0&&y+1<height){
            for(const d of [-width,-1,1,width]){
              const v=decoded[q+4*d+channel];center=sign>0?Math.min(center,v):Math.max(center,v);
            }
          }
          const remaining=Math.max(sign*(decoded[q+offset+channel]-center),sign*(decoded[q-offset+channel]-center));
          if(remaining>=strength*.48)continue;
          // A stroke continues along its tangent. Ignore isolated scanner grain.
          const tangent=(dx*width-dy)*4;
          if(x<Math.abs(dy)||x+Math.abs(dy)>=width||y<dx||y+dx>=height)continue;
          const neighbor=Math.min(Math.abs(source[p+tangent+channel]-a),Math.abs(source[p-tangent+channel]-a));
          if(neighbor>Math.max(5,strength*.30))continue;
          // A continuous pen line also forms a ridge on nearby parallel profiles.
          let support=0;
          for(const k of [-2,-1,1,2]){
            const cx=x-k*dy,cy=y+k*dx;
            if(cx<xx||cx+xx>=width||cy<Math.abs(yy)||cy+Math.abs(yy)>=height)continue;
            const u=p+tangent*k+channel;
            if(Math.min(sign*(source[u+offset]-source[u]),sign*(source[u-offset]-source[u]))>=strength*.55)support++;
          }
          if(support<3 || protectedInk?.(x,y))continue;
          if(!onLoss)return true;
          onLoss(x,y);lost=true;break;
        }
        if(lost)break;
      }
    }
  }
  return false;
}
async function candidatePixels(blob,width,height){
  const bitmap=await openBitmap(blob,{imageOrientation:'none',colorSpaceConversion:'none'});
  const canvas=new OffscreenCanvas(width,height);
  try{
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(bitmap,0,0,width,height);
    return ctx.getImageData(0,0,width,height).data;
  }finally{bitmap.close();canvas.width=1;canvas.height=1;}
}
// Copy detected stroke pixels from the source with bounded palette rounding. A color-key
// mask makes the unused pixels transparent. Each strip is cropped independently.
async function repairScanInk(source,width,height,mask,bg,fg,paperColor){
  const blob=bytes=>new Blob([bytes],{type:'image/jpeg'});
  const paper=await openBitmap(blob(bg)),ink=await openBitmap(blob(fg)).catch(e=>{paper.close();throw e;});
  const band=384,halo=4,stride=Math.ceil(width/8);
  const canvas=new OffscreenCanvas(width,band+2*halo),ctx=canvas.getContext('2d',{willReadFrequently:true});
  const patches=[];
  try{
    for(let top=0;top<height;top+=band){
      const bottom=Math.min(height,top+band),first=Math.max(0,top-halo),end=Math.min(height,bottom+halo);
      function plane(bitmap){
        ctx.drawImage(bitmap,0,-first,width,height);
        return ctx.getImageData(0,0,width,end-first).data;
      }
      const predicted=plane(paper),foreground=plane(ink);
      for(let y=first;y<end;y++)for(let x=0;x<width;x++){
        if(!(mask[y*stride+(x>>3)]&(128>>(x&7))))continue;
        const p=((y-first)*width+x)*4;
        predicted[p]=foreground[p];predicted[p+1]=foreground[p+1];predicted[p+2]=foreground[p+2];
      }
      const marked=new Uint8Array(width*(end-first));
      let minX=width,maxX=-1,minY=end,maxY=-1;
      function mark(x,y){
        marked[(y-first)*width+x]=1;
        minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
      }
      lostInk(source,predicted,width,height,top,bottom,first,mark,(x,y)=>{
        // An existing full-resolution ink pixel within one pixel already
        // represents this stroke. Protect separate faint marks outside it.
        for(let yy=Math.max(0,y-1);yy<=Math.min(height-1,y+1);yy++)
          for(let xx=Math.max(0,x-1);xx<=Math.min(width-1,x+1);xx++)
            if(mask[yy*stride+(xx>>3)]&(128>>(xx&7)))return true;
        return false;
      });
      if(maxX<0)continue;
      const w=maxX-minX+1,h=maxY-minY+1;
      const indexed=new Uint8Array(w*h),colors=[paperColor],palette=new Map();
      let overflow=false;
      const rgb=(x,y)=>{
        const i=(y*width+x)*4;
        return [source[i],source[i+1],source[i+2]].map(v=>Math.min(255,Math.round(v/8)*8));
      };
      for(let y=minY;y<=maxY&&!overflow;y++)for(let x=minX;x<=maxX;x++){
        if(!marked[(y-first)*width+x])continue;
        const c=rgb(x,y),key=c[0]*65536+c[1]*256+c[2];
        let index=palette.get(key);
        if(index===undefined){
          if(colors.length===256){overflow=true;break;}
          index=colors.length;colors.push(c);palette.set(key,index);
        }
        indexed[(y-minY)*w+x-minX]=index;
      }
      let raw=indexed;
      if(overflow){
        raw=new Uint8Array(w*h*3);
        raw.set(paperColor);
        for(let filled=3;filled<raw.length;filled*=2)raw.copyWithin(filled,0,Math.min(filled,raw.length-filled));
        for(let y=minY;y<=maxY;y++)for(let x=minX;x<=maxX;x++){
          if(!marked[(y-first)*width+x])continue;
          const i=(y*width+x)*4,j=((y-minY)*w+x-minX)*3;
          raw[j]=source[i];raw[j+1]=source[i+1];raw[j+2]=source[i+2];
          if(raw[j]===paperColor[0]&&raw[j+1]===paperColor[1]&&raw[j+2]===paperColor[2])raw[j+2]^=1;
        }
      }
      patches.push({x:minX,y:minY,w,h,colors:overflow?null:colors,bytes:await scanMaskBytes(raw)});
    }
  }finally{paper.close();ink.close();canvas.width=1;canvas.height=1;}
  return patches;
}
