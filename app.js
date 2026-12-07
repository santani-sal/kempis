'use strict';
const $=s=>document.querySelector(s);
const byId=id=>document.getElementById(id);
const queue=[];
const mode=byId('mode'), picker=byId('picker'), drop=byId('drop'), notice=byId('notice');
let bundle=null, bundleError='', alternate=null;
let busy=false, archive=null, jobCounter=0, worker=null, pending=null, runAfterPick=false;
const levels={
  auto:{light:'Mempertahankan resolusi asli dengan kualitas foto tertinggi.',balanced:'Menjaga resolusi asli dan mengutamakan keterbacaan tulisan.',max:'Mengompresi foto lebih kuat sambil menjaga resolusi asli.'},
  zip:{light:'Membuat arsip lebih cepat dengan kompresi ringan.',balanced:'Menyeimbangkan ukuran arsip dan waktu pemrosesan.',max:'Mencoba ukuran arsip terkecil dengan waktu proses lebih lama.'}
};
function level(){return $('input[name="level"]:checked').value;}
function size(bytes){
  if(bytes<1000)return bytes+' B';
  const power=Math.min(3,Math.floor(Math.log(bytes)/Math.log(1000)));
  return (bytes/1000**power).toLocaleString('id-ID',{maximumFractionDigits:2})+' '+['B','KB','MB','GB'][power];
}
function comparison(before,after) {
  if(before===after)return 'Ukuran sama';
  if(!before)return 'Bertambah '+size(after);
  const value=Math.abs(100*(before-after)/before);
  return (after<before?'Hemat ':'Lebih besar ')+(value<.1?'<0,1':value.toLocaleString('id-ID',{maximumFractionDigits:1}))+'%';
}
function icon(name){const el=document.createElementNS('http://www.w3.org/2000/svg','svg');el.setAttribute('aria-hidden','true');const use=document.createElementNS(el.namespaceURI,'use');use.setAttribute('href','#i-'+name);el.append(use);return el;}
function el(tag,cls,value){const n=document.createElement(tag);if(cls)n.className=cls;if(value!=null)n.textContent=value;return n;}
function storeResult(r){return {...r,url:URL.createObjectURL(r.blob)};}
function release(r){
  if(!r)return;
  if(alternate===r)clearSaveOptions();
  URL.revokeObjectURL(r.url);
}
function resetBundle(){release(bundle);bundle=null;bundleError='';}
function resetArchive(){release(archive);archive=null;for(const item of queue){if(item.state==='archived')item.state='ready';}}
function resetItem(item){release(item.output);item.output=null;item.state='ready';item.error='';}
function say(msg){notice.textContent=msg;}
function markChanged(){resetBundle();resetArchive();queue.forEach(resetItem);say('');render();}
class SizeTargetError extends Error {}
function job(action,data){
  return new Promise((resolve,reject)=>{
    try {
      if(!worker){
        worker=new Worker('codec-worker.js?v=8');
        worker.onmessage=({data})=>{if(!pending||pending.id!==data.id)return;const next=pending;pending=null;if(data.miss){
          const {attempted,limit,note}=data.miss;
          const format=n=>n.toLocaleString('id-ID')+' byte';
          next.reject(new SizeTargetError('Target belum tercapai. Hasil '+format(attempted)+', batas '+format(limit)+'. '+(note||'')));
        }else if(data.error)next.reject(Error(data.error));else next.resolve(data.result);};
        worker.onerror=()=>{const current=pending;pending=null;worker.terminate();worker=null;if(current)current.reject(Error('Mesin kompresi terhenti. Coba file yang lebih kecil atau muat ulang halaman.'));};
      }
      const id=++jobCounter;pending={id,resolve,reject};worker.postMessage({id,action,level:level(),...data});
    } catch(e){pending=null;reject(e);}
  });
}
function rowFor(item) {
  const node=el('div','row'),file=item.file;
  const ext=(file.name.includes('.')?file.name.split('.').pop():'FILE').slice(0,5).toUpperCase();
  node.append(el('span','file-badge',ext));
  const text=el('div','file-data');text.append(el('p','filename',file.name));
  const info=el('div','detail',size(file.size));
  if(item.output){
    info.textContent+=' → '+size(item.output.blob.size)+' · '+comparison(file.size,item.output.blob.size);
    const note=item.output.note || 'Hasil '+item.output.name.split('.').pop().toUpperCase();
    text.append(info,el('div','result-note',note));
    const link=el('a','dl');
    link.append(icon('save'),el('span','',downloadLabel(item.output)));
    setDownload(link,item.output);
    const actions=el('div','row-actions'),view=el('button','view-button','Lihat hasil');
    view.setAttribute('aria-label','Lihat hasil '+file.name);
    view.onclick=()=>openResultPreview(item.output,item.file);
    actions.append(view,link);node.append(text,actions);
  } else {
    const state={ready:'Siap dikompres',working:'Sedang memproses…',archived:'Tersimpan dalam ZIP',limited:item.error,error:item.error};
    info.textContent+=' · '+state[item.state];if(item.state==='error')info.classList.add('problem');text.append(info);node.append(text);
  }
  const remove=el('button','iconbtn');remove.append(icon('x'));remove.disabled=busy;remove.title='Hapus '+file.name;remove.setAttribute('aria-label',remove.title);
  remove.onclick=async()=>{
    if(busy)return;
    const rebuild=Boolean(item.output);
    resetArchive();
    release(item.output);
    queue.splice(queue.indexOf(item),1);
    say('');
    if(rebuild){
      busy=true;
      try{await prepareBundle();}finally{busy=false;}
    }
    render();
  };node.append(remove);
  return node;
}
function render(){
  byId('hint').textContent=levels[mode.value][level()];
  byId('count').textContent=queue.length+' file';
  byId('empty').hidden=!!queue.length;byId('clear').hidden=!queue.length;
  byId('rows').replaceChildren(...queue.map(rowFor));
  const outputs=queue.filter(item=>item.output);
  byId('result-foot').hidden=!archive&&!outputs.length;
  const all=byId('download-all'),summary=byId('summary');
  const primary=archive || (outputs.length===1 ? outputs[0].output : bundle);
  const preview=byId('preview-all');
  preview.hidden=!primary;
  preview.textContent=archive||bundle?'Lihat isi ZIP':'Lihat hasil';
  preview.onclick=primary?()=>openResultPreview(primary,!archive&&outputs.length===1?outputs[0].file:null):null;
  all.hidden=!primary;
  setDownload(all,primary);
  byId('other-save').hidden=!primary;
  byId('other-save').onclick=primary?()=>showSaveOptions(primary,false):null;
  if(archive){
    const total=queue.reduce((v,i)=>v+i.file.size,0);
    summary.textContent='Arsip ZIP · '+size(total)+' → '+size(archive.blob.size)+' · '+comparison(total,archive.blob.size);
    all.lastElementChild.textContent='Unduh arsip ZIP';
  } else {
    const from=outputs.reduce((n,i)=>n+i.file.size,0),to=outputs.reduce((n,i)=>n+i.output.blob.size,0);
    summary.textContent=outputs.length+' file selesai · '+size(from)+' → '+size(to)+' · '+comparison(from,to);
    if(bundleError)summary.textContent+=' · ZIP gabungan belum tersedia. Unduh per file. '+bundleError;
    if(primary)all.lastElementChild.textContent=outputs.length===1 ? downloadLabel(primary) : 'Unduh '+outputs.length+' dari '+queue.length+' file (.zip)';
  }
  for(const c of document.querySelectorAll('#choose,#clear,#mode,#run,#demo,input[name=level]'))c.disabled=busy;
  $('#run span').textContent=busy?'Memproses…':'Kompres sekarang';
}
function addFiles(files){
  if(busy)return;
  let added=0;const skipped=[];
  for(const file of files){
    if(file.size>100000000){skipped.push(file.name+' melebihi 100 MB');continue;}
    if(queue.some(i=>i.file.name===file.name && i.file.size===file.size && i.file.lastModified===file.lastModified)){skipped.push(file.name+' sudah ada');continue;}
    queue.push({file,state:'ready',output:null,error:''});added++;
  }
  if(added)resetArchive();
  say(skipped.join(' · '));render();return added;
}
function getArchiveEntries(items){return items.map(i=>({name:i.file.name,blob:i.file,modified:i.file.lastModified}));}
async function run(){
  if(busy)return;
  if(!queue.length){runAfterPick=true;picker.click();return;}
  busy=true;say('');render();
  try{
    if(mode.value==='zip'){
      resetArchive();for(const i of queue){resetItem(i);i.state='working';}render();
      archive=storeResult(await job('zip',{entries:getArchiveEntries(queue)}));
      for(const i of queue)i.state='archived';
    } else {
      const waiting=queue.filter(i=>!i.output);
      if(!waiting.length){
        if(bundleError)await prepareBundle();
        say('Hasil yang tersedia bisa diunduh dari antrean.');return;
      }
      resetBundle();
      for(const i of waiting){
        i.state='working';render();
        try{i.output=storeResult(await job('file',{file:i.file}));i.state='done';}
        catch(e){i.error=e.message;i.state=e instanceof SizeTargetError?'limited':'error';}
      }
      await prepareBundle();
    }
    const failed=queue.filter(i=>i.state==='error').length;
    const limited=queue.filter(i=>i.state==='limited').length;
    if(failed || limited){
      const results=[];
      const ready=queue.filter(i=>i.output).length;
      if(ready)results.push(ready+' file siap diunduh');
      if(limited)results.push(limited+' file belum memenuhi target ukuran');
      if(failed)results.push(failed+' file tidak dapat diproses');
      say(results.join(' · ')+'. Lihat rincian di antrean.');
    }else say('Kompresi selesai. Lihat hasilnya atau unduh langsung.');
  }catch(e){for(const i of queue)if(i.state==='working')i.state='ready';say(e.message);}
  finally{busy=false;render();}
}
async function prepareBundle(){
  resetBundle();
  const completed=queue.filter(i=>i.output);
  render();
  if(completed.length<2)return;
  try{
    const entries=completed.map(i=>({name:i.output.name,blob:i.output.blob,originalBytes:i.file.size}));
    const result=await job('bundle',{entries});
    bundle=storeResult({...result,name:'Kempis-hasil.zip'});
  } catch(error){bundleError=error.message;}
}
function downloadLabel(result){return 'Unduh '+result.name.split('.').pop().toUpperCase();}
function setDownload(link,result){
  if(!result){
    link.removeAttribute('href');link.removeAttribute('download');link.removeAttribute('aria-label');link.onclick=null;
    return;
  }
  link.href=result.url;link.download=result.name;
  link.setAttribute('aria-label',link.id==='download-all'?'Unduh hasil '+result.name:'Unduh '+result.name);
  link.onclick=()=>showSaveOptions(result);
}
function clearSaveOptions(){
  alternate=null;
  byId('save-options').hidden=true;
  byId('open-result').removeAttribute('href');
}
function showSaveOptions(result,requested=true){
  alternate=result;
  const file=new File([result.blob],result.name,{type:result.blob.type});
  byId('save-file-name').textContent='Pilihan simpan untuk '+result.name;
  byId('save-native').hidden=typeof window.showSaveFilePicker!=='function'||window.top!==window.self;
  let canShare=false;
  try{canShare=Boolean(navigator.canShare?.({files:[file]}));}catch{}
  byId('share-file').hidden=!canShare;
  byId('open-site').hidden=window.top===window.self;
  byId('open-result').href=result.url;
  byId('save-options').hidden=false;
  say(requested?'Unduhan diminta. Cek daftar unduhan browser atau pilih cara simpan lain.':'Pilih cara menyimpan '+result.name+'.');
}
byId('save-native').onclick=async()=>{
  const result=alternate;
  if(!result)return;
  let stream;
  try{
    const handle=await window.showSaveFilePicker({suggestedName:result.name});
    stream=await handle.createWritable();
    await stream.write(result.blob);
    await stream.close();
    say(result.name+' berhasil disimpan.');
  } catch(error){
    if(stream)await stream.abort().catch(()=>{});
    say(error.name==='AbortError'?'Penyimpanan dibatalkan. Hasil masih tersedia.':'Browser tidak dapat menyimpan ke lokasi itu. Coba tombol Unduh atau buka hasil di tab baru.');
  }
};
byId('share-file').onclick=async()=>{
  const result=alternate;
  if(!result)return;
  try{
    const file=new File([result.blob],result.name,{type:result.blob.type});
    await navigator.share({files:[file]});
  } catch(error){
    say(error.name==='AbortError'?'Berbagi dibatalkan. Hasil masih tersedia.':'Menu berbagi tidak tersedia. Gunakan tautan unduh.');
  }
};
byId('choose').onclick=()=>{runAfterPick=false;picker.click();};
picker.oncancel=()=>{runAfterPick=false;};
picker.onchange=()=>{const go=runAfterPick;runAfterPick=false;const count=addFiles(picker.files);picker.value='';if(go&&count)run();};
let dragDepth=0;
for(const name of ['dragenter','dragover','dragleave','drop'])window.addEventListener(name,e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
drop.ondragenter=e=>{e.preventDefault();if(!busy && e.dataTransfer.types.includes('Files')){dragDepth++;drop.classList.add('drag');}};
drop.ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect=busy?'none':'copy';};
drop.ondragleave=()=>{if(--dragDepth<=0){drop.classList.remove('drag');dragDepth=0;}};
drop.ondrop=e=>{e.preventDefault();dragDepth=0;drop.classList.remove('drag');if(!busy)addFiles(e.dataTransfer.files);};
mode.onchange=markChanged;document.querySelectorAll('input[name=level]').forEach(r=>r.onchange=markChanged);
byId('run').onclick=run;
byId('clear').onclick=()=>{resetBundle();resetArchive();queue.forEach(i=>release(i.output));queue.length=0;say('');render();};
byId('demo').onclick=async()=>{
  try{
    byId('demo').disabled=true;
    const response=await fetch('assets/Contoh-laporan.pdf');
    if(!response.ok)throw Error();
    addFiles([new File([await response.blob()],'Contoh-laporan.pdf',{type:'application/pdf',lastModified:1700000000000})]);
  }catch{say('File contoh belum bisa dibuka. Pilih file dari perangkatmu.');}
  finally{render();}
};
$('.guide').onclick=byId('show-formats').onclick=()=>byId('help').showModal();
byId('close-help').onclick=()=>byId('help').close();
byId('help').onclick=e=>{if(e.target===byId('help'))byId('help').close();};
render();
