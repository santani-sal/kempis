'use strict';

// Each view owns its decoder, object URLs, and pending work. Closing or switching
// a view invalidates all of them before another file can paint into the dialog.
const openResultPreview=(()=>{
  const id=s=>document.getElementById('preview'+(s?'-'+s:''));
  const dialog=id(''),scroll=id('scroll'),content=id('content'),status=id('status');
  const ext=name=>(name.split('.').pop()||'').toLowerCase();
  let session,current,history=[],side='result',rerender,position;
  const elements=(node,name)=>node.getElementsByTagNameNS('*',name);
  const first=(node,name)=>elements(node,name)[0];
  const attr=(node,name)=>Array.from(node.attributes).find(a=>a.localName===name)?.value;
  const fitWidth=()=>Math.max(100,scroll.clientWidth-24);
  const active=c=>current===c && dialog.open;
  const check=c=>{if(!active(c))throw Error('Tampilan telah ditutup.');};
  function dispose(){
    const old=current;current=null;rerender=null;
    if(old)for(const release of old.release)release();
  }
  function note(c,text){if(active(c))status.textContent=text;}
  function sheet(c){
    check(c);
    const box=el('div','preview-sheet');content.replaceChildren(box);
    const resize=()=>{box.style.width=fitWidth()+'px';};
    resize();rerender=resize;return box;
  }
  function fallback(c,message){
    if(!active(c))return;
    const box=sheet(c);box.textContent=message;id('zoom-label').hidden=true;id('pages').hidden=true;
    note(c,'Pratinjau terbatas · '+size(c.blob.size));
  }
  function restoreScroll(c){
    if(active(c)&&position){scroll.scrollTo(position.left,position.top);position=null;}
  }
  function button(parent,label,onClick){
    const b=el('button','preview-entry',label);b.onclick=onClick;parent.append(b);return b;
  }
  function openArchiveReader(c){
    const worker=new Worker('preview-archive.js?v=8'), waiting=new Map();let serial=0;
    function stop(){
      worker.terminate();
      for(const p of waiting.values())p.reject(Error('Pembaca arsip ditutup.'));
      waiting.clear();
    }
    c.release.push(stop);worker.onerror=stop;
    worker.onmessage=({data})=>{
      const pending=waiting.get(data.id);if(!pending)return;
      waiting.delete(data.id);
      if(data.error)pending.reject(Error(data.error));else pending.resolve(data.result);
    };
    return args=>new Promise((resolve,reject)=>{
      check(c);waiting.set(++serial,{resolve,reject});worker.postMessage({id:serial,...args});
    });
  }
  function enter(c,blob,name){
    if(!active(c))return;
    history.push({blob,name});show();
  }
  async function readMember(c,read,name){
    try{const blob=await read({name});enter(c,blob,name);}catch(e){note(c,e.message);}
  }
  async function imageView(c,extension){
    const types={jpg:'jpeg',jpeg:'jpeg',tif:'tiff'};
    const blob=c.blob.slice(0,c.blob.size,'image/'+(types[extension]||extension));
    const img=new Image(),url=URL.createObjectURL(blob);c.release.push(()=>URL.revokeObjectURL(url));
    img.alt=c.name;img.src=url;await img.decode();check(c);
    const w=img.naturalWidth,h=img.naturalHeight;
    id('zoom-label').hidden=false;
    rerender=()=>{const z=id('zoom').value;img.style.width=(z==='fit'?Math.min(w,fitWidth()):w*Number(z))+'px';img.style.height='auto';};
    content.replaceChildren(img);rerender();restoreScroll(c);note(c,w+' × '+h+' piksel · '+size(c.blob.size));
  }
  async function pdfView(c){
    const base=new URL('vendor/pdfjs/',document.baseURI);
    const pdfjs=await import('./vendor/pdfjs/pdf.min.mjs?v=9');check(c);
    pdfjs.GlobalWorkerOptions.workerSrc=new URL('pdf.worker.min.mjs?v=9',base).href;
    const config={data:new Uint8Array(await c.blob.arrayBuffer()),isEvalSupported:false,enableXfa:false,
      cMapUrl:new URL('cmaps/',base).href,cMapPacked:true,standardFontDataUrl:new URL('standard_fonts/',base).href,
      wasmUrl:new URL('wasm/',base).href,iccUrl:new URL('iccs/',base).href};
    check(c);
    const loader=pdfjs.getDocument(config);c.release.push(()=>{loader.destroy().catch(()=>{});});
    const doc=await loader.promise;check(c);
    let page=Math.min(position?.page||1,doc.numPages),serial=0,job=null;
    async function paint(){
      const ticket=++serial;
      if(job)job.cancel();
      try{
        const pg=await doc.getPage(page);if(!active(c)||ticket!==serial)return;
        const initial=pg.getViewport({scale:1}),z=id('zoom').value;
        const scale=z==='fit'?fitWidth()/initial.width:(96/72)*Number(z);
        const css=pg.getViewport({scale});
        const dpr=Math.min(window.devicePixelRatio||1,2,Math.sqrt(10_000_000/(css.width*css.height)),8192/Math.max(css.width,css.height));
        const pixels=pg.getViewport({scale:scale*dpr}),canvas=el('canvas');
        canvas.width=Math.max(1,Math.ceil(pixels.width));canvas.height=Math.max(1,Math.ceil(pixels.height));
        canvas.style.width=css.width+'px';canvas.style.height=css.height+'px';
        canvas.setAttribute('aria-label','Halaman '+page+' dari '+doc.numPages);
        const task=pg.render({canvas,canvasContext:canvas.getContext('2d'),viewport:pixels});job=task;
        await task.promise;if(!active(c)||ticket!==serial)return;
        job=null;c.page=page;content.replaceChildren(canvas);restoreScroll(c);
        id('page').textContent='Halaman '+page+' dari '+doc.numPages;
        id('prev').disabled=page===1;id('next').disabled=page===doc.numPages;
        note(c,'PDF · '+doc.numPages+' halaman · '+size(c.blob.size));
      }catch(e){if(active(c)&&ticket===serial && e.name!=='RenderingCancelledException')fallback(c,'Halaman PDF ini belum bisa ditampilkan.');}
    }
    id('zoom-label').hidden=false;id('pages').hidden=doc.numPages<=1;
    const go=delta=>{page=Math.max(1,Math.min(doc.numPages,page+delta));scroll.scrollTo(0,0);paint();};
    id('prev').onclick=()=>go(-1);id('next').onclick=()=>go(1);rerender=paint;await paint();
  }
  function officeText(node){
    return Array.from(elements(node,'t'),v=>v.textContent).join('');
  }
  function paragraphs(box,root,odf){
    const nodes=odf?root.querySelectorAll('*|p, *|h'):elements(root,'p');
    for(let i=0;i<Math.min(nodes.length,300);i++){
      const t=odf?nodes[i].textContent:officeText(nodes[i]);if(t.trim())box.append(el('p','',t));
    }
    if(nodes.length>300)box.append(el('p','','Menampilkan 300 paragraf pertama.'));
    if(!nodes.length)box.append(el('p','','Halaman ini tidak memuat paragraf teks.'));
  }
  function cells(box,root,shared,odf){
    const table=el('table'),rows=elements(root,odf?'table-row':'row');
    for(let i=0;i<Math.min(rows.length,100);i++){
      const row=el('tr');
      const fields=Array.from(rows[i].children).filter(n=>odf?['table-cell','covered-table-cell'].includes(n.localName):n.localName==='c');
      for(const cell of fields.slice(0,40)){
        const val=first(cell,'v')?.textContent||'',ref=cell.getAttribute('r')||'';
        const f=first(cell,'f')?.textContent;
        const text=odf?Array.from(elements(cell,'p'),n=>n.textContent).join(' ')||attr(cell,'value')||'':
          cell.getAttribute('t')==='s'?shared[Number(val)]||'':cell.getAttribute('t')==='inlineStr'?officeText(cell):val||(f?'='+f:'');
        const td=el('td','',text);if(ref){td.title=ref;const col=ref.replace(/[0-9]/g,'');td.prepend(el('small','cell-ref',col+' '));}
        row.append(td);
      }
      table.append(row);
    }
    box.append(table);
    if(!rows.length)box.append(el('p','','Lembar ini kosong.'));
  }
  async function archiveView(c,format){
    const read=openArchiveReader(c),names=await read({blob:c.blob});check(c);
    if(format==='zip'){
      if(names.length===1 && !c.listOnly && history.length<4){await readMember(c,read,names[0]);if(!active(c))return;}
      const box=sheet(c);box.append(el('h3','','Isi arsip'));
      names.slice(0,500).forEach(n=>button(box,n,()=>readMember(c,read,n)));
      note(c,names.length+' file di dalam ZIP'+(names.length>500?' · 500 pertama ditampilkan':''));
      return;
    }
    async function xml(name){
      const source=await read({name,xml:true});check(c);
      if(/<!DOCTYPE/i.test(source))throw Error();
      const doc=new DOMParser().parseFromString(source,'application/xml');if(elements(doc,'parsererror').length)throw Error();return doc;
    }
    const box=sheet(c),odf=['odt','odp','ods'].includes(format);
    note(c,'Pratinjau isi '+format.toUpperCase()+' · Tata letak disederhanakan.');
    let partList=[],draw,partVersion=0;
    const isSheet=['xlsx','ods'].includes(format);
    if(odf){
      const doc=await xml('content.xml');
      const nodes=format==='odt'?[first(doc,'text')]:Array.from(elements(doc,format==='ods'?'table':'page'));
      partList=nodes.filter(Boolean).map((node,i)=>({label:attr(node,'name')||(isSheet?'Lembar ':'Halaman ')+(i+1),node}));
      draw=async(area,part)=>isSheet?cells(area,part.node,[],true):paragraphs(area,part.node,true);
    }else if(format==='xlsx'){
      const wb=await xml('xl/workbook.xml'),rels=await xml('xl/_rels/workbook.xml.rels');
      const targets=new Map(Array.from(elements(rels,'Relationship'),r=>[attr(r,'Id'),attr(r,'Target')]));
      partList=Array.from(elements(wb,'sheet'),sh=>{
        const t=targets.get(attr(sh,'id'));if(!t)return null;
        const path=new URL(t,'https://package.invalid/xl/').pathname.slice(1);
        return names.includes(path)?{label:attr(sh,'name'),path}:null;
      }).filter(Boolean);
      const sst=names.includes('xl/sharedStrings.xml')?await xml('xl/sharedStrings.xml'):null;
      const shared=sst?Array.from(elements(sst,'si'),officeText):[];
      draw=async(area,part)=>cells(area,await xml(part.path),shared,false);
    }else{
      const paths=format==='docx'?['word/document.xml']:names.filter(n=>/^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
      partList=paths.map((path,i)=>({label:format==='docx'?'Dokumen':'Slide '+(i+1),path}));
      draw=async(area,part)=>paragraphs(area,await xml(part.path),false);
    }
    check(c);
    const section=el('div'),media=names.filter(n=>/^(?:word\/media|ppt\/media|xl\/media|Pictures)\/.+\.(png|jpe?g|webp|gif|bmp)$/i.test(n));
    async function select(i){
      const v=++partVersion,inner=el('div');
      try{if(partList[i])await draw(inner,partList[i]);check(c);if(v===partVersion)section.replaceChildren(inner);}
      catch{if(active(c)&&v===partVersion)section.textContent='Bagian ini belum bisa ditampilkan.';}
    }
    if(partList.length>1){
      const selectPart=el('select');selectPart.setAttribute('aria-label',isSheet?'Pilih lembar':'Pilih slide');
      for(const [i,p] of partList.entries())selectPart.add(new Option(p.label,String(i)));
      selectPart.onchange=()=>select(Number(selectPart.value));box.append(selectPart);
    }else if(partList[0])box.append(el('h3','',partList[0].label));
    if(isSheet)box.append(el('p','','Isi sel tersimpan · hingga 100 baris dan 40 sel per baris.'));
    box.append(section);await select(0);check(c);
    if(media.length){
      box.append(el('h3','','Gambar dalam dokumen'));
      media.slice(0,100).forEach(n=>button(box,n.split('/').pop(),()=>readMember(c,read,n)));
    }
  }
  async function show(listOnly=false){
    dispose();
    const item=history[history.length-1],c={...item,listOnly,release:[]};current=c;
    id('title').textContent=c.name;id('zoom-label').hidden=true;id('pages').hidden=true;
    id('page').textContent='';id('prev').disabled=true;id('next').disabled=true;
    id('back').hidden=history.length<2;id('back').textContent='‹ Kembali';
    id('compare').hidden=!session.original;
    id('result').setAttribute('aria-pressed',String(side==='result'));id('original').setAttribute('aria-pressed',String(side==='original'));
    content.replaceChildren();scroll.scrollTo(0,0);note(c,'Membuka pratinjau…');
    try{
      const format=ext(c.name);
      if(['jpg','jpeg','png','webp','gif','bmp','avif'].includes(format))await imageView(c,format);
      else if(format==='pdf')await pdfView(c);
      else if(['zip','docx','xlsx','pptx','odt','ods','odp'].includes(format))await archiveView(c,format);
      else if(['txt','csv','tsv','json','md','log','xml','yaml','yml','html','css','js'].includes(format)){
        const sample=await c.blob.slice(0,64000).text(),box=sheet(c);box.append(el('pre','',sample));
        note(c,'Teks · '+size(c.blob.size)+(c.blob.size>64000?' · 64 KB pertama':''));
      }else fallback(c,'Format ini belum memiliki pratinjau visual. File tersedia di tombol Unduh hasil.');
    }catch{fallback(c,'Isi file ini belum dapat ditampilkan di browser.');}
  }
  function switchSide(next){
    if(current)position={top:scroll.scrollTop,left:scroll.scrollLeft,page:current.page};
    side=next;
    const item=next==='result'?session.result:{blob:session.original,name:session.original.name};
    history=[item];show();
  }
  id('back').onclick=()=>{if(history.length>1){history.pop();show(true);}};
  id('result').onclick=()=>switchSide('result');id('original').onclick=()=>switchSide('original');
  id('close').onclick=()=>dialog.close();id('zoom').onchange=()=>rerender?.();
  dialog.addEventListener('close',()=>{dispose();session=null;history=[];content.replaceChildren();setDownload(id('download'),null);});
  let width=0;
  new ResizeObserver(()=>{if(scroll.clientWidth!==width){width=scroll.clientWidth;if(dialog.open)rerender?.();}}).observe(scroll);
  return (result,original)=>{
    session={result,original};position=null;id('zoom').value='fit';
    setDownload(id('download'),result);
    id('download').lastChild.textContent='Unduh hasil (.'+result.name.split('.').pop().toLowerCase()+')';
    dialog.showModal();switchSide('result');
  };
})();
