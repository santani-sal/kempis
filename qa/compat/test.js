'use strict';
const frame = document.querySelector('iframe') || {contentDocument:document};
const status = document.querySelector('#status') || document.createElement('output');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(description, test) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const value = test();
    if (value) return value;
    await delay(100);
  }
  throw Error(description);
}
async function test() {
  const doc = await until('Kempis selesai dimuat', () => frame.contentDocument?.querySelector('#demo') && frame.contentDocument.readyState === 'complete' && frame.contentDocument);
  const el = id => doc.getElementById(id);
  const csv = 'No,Catatan\n' + '1001,KEMPIS QA 707 contoh sintetis\n'.repeat(210);
  const files = new DataTransfer();
  files.items.add(new File([csv], 'contoh.csv', {type:'text/csv'}));
  el('picker').files = files.files;
  el('picker').dispatchEvent(new Event('change', {bubbles:true}));
  el('demo').click();
  await until('Dua file harus masuk antrean', () => doc.querySelectorAll('#rows .row').length === 2);
  el('run').click();
  await until('Dua hasil harus tersedia', () => !el('run').disabled && doc.querySelectorAll('#rows .row a[download]').length === 2);
  const detail = [];
  for (const row of doc.querySelectorAll('#rows .row')) {
    const isPdf = row.innerText.includes('Contoh-laporan.pdf');
    row.querySelector('.view-button').click();
    if (isPdf) {
      await until('Render PDF halaman 1', () => doc.querySelector('#preview-content canvas[aria-label="Halaman 1 dari 3"]'));
      el('preview-next').click();
      const canvas = await until('Render PDF halaman 2', () => doc.querySelector('#preview-content canvas[aria-label="Halaman 2 dari 3"]'));
      el('preview-zoom').value = '2';
      el('preview-zoom').dispatchEvent(new Event('change'));
      await until('Render ulang zoom PDF', () => doc.querySelector('#preview-content canvas') !== canvas && doc.querySelector('#preview-content canvas[aria-label="Halaman 2 dari 3"]'));
    } else {
      await until('Isi CSV harus terbaca', () => el('preview-content').querySelector('pre')?.textContent.includes('KEMPIS QA 707'));
    }
    const link = el('preview-download');
    const data = new Uint8Array(await (await fetch(link.href)).arrayBuffer());
    const file = link.download;
    const csvBytes = new TextEncoder().encode(csv).length;
    const original = isPdf ? (await (await fetch('/assets/Contoh-laporan.pdf')).blob()).size : csvBytes;
    if (!(data.length > 0 && data.length <= Math.min(5000000,Math.floor(original / 5)))) throw Error('Ukuran hasil ' + file);
    if (file.endsWith('.zip') ? data[0] !== 80 || data[1] !== 75 : String.fromCharCode(...data.slice(0,4)) !== '%PDF') throw Error('Format hasil ' + file);
    detail.push({file,original,bytes:data.length});
    if (isPdf && new URLSearchParams(location.search).has('nativeSave')) {
      link.scrollIntoView({block:'center'});
      detail[detail.length - 1].sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), b => b.toString(16).padStart(2,'0')).join('');
      continue;
    }
    const closed = new Promise(resolve => el('preview').addEventListener('close', resolve, {once:true}));
    el('preview-close').click();
    await closed;
  }
  return detail;
}
(async () => {
  let result = {agent:navigator.userAgent, viewport:[innerWidth,innerHeight], ok:false};
  try { result.files = await test(); result.ok = true; } catch(e) { result.error = String(e); }
  status.textContent = JSON.stringify(result);
  await fetch('/qa-result',{method:'POST',body:JSON.stringify(result)});
})();
