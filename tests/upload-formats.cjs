'use strict';
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.resolve(__dirname, '..');
const worker = vm.createContext({Blob, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer,
  DataView, setTimeout, clearTimeout, console});
worker.self = worker;
worker.importScripts = (...names) => {
  for (const name of names) {
    const filename = path.join(root, name.split('?')[0]);
    vm.runInContext(readFileSync(filename, 'utf8'), worker, {filename});
  }
};
worker.importScripts('codec-worker.js');
async function compress(name, contents) {
  let reply;
  worker.postMessage = value => { reply = value; };
  const file = Object.assign(new Blob([contents]), {name});
  await worker.onmessage({data: {id: 1, action: 'file', file}});
  return reply;
}

test('Text mentioning a PDF header remains losslessly downloadable', async () => {
  for (const prefix of ['Keterangan %PDF-1.7', '%PDF-1.7']) {
    const content = (prefix + '\n').repeat(400);
    const reply = await compress('panduan.txt', content);
    assert.equal(reply.result.name, 'panduan.txt.zip');
    const archive = new Uint8Array(await reply.result.blob.arrayBuffer());
    const header = new DataView(archive.buffer);
    const start = 30 + header.getUint16(26, true) + header.getUint16(28, true);
    const end = start + header.getUint32(18, true);
    const unpacked = worker.pako.inflateRaw(archive.subarray(start,end));
    assert.equal(new TextDecoder().decode(unpacked), content);
  }
});

test('Empty input, misleading PDF and image extensions are explicitly rejected', async () => {
  for (const [name, data, reason] of [
    ['kosong.txt', '', /kosong/i],
    ['laporan.pdf', 'bukan PDF\n'.repeat(500), /header PDF/],
    ['foto.jpg', 'bukan gambar\n'.repeat(500), /format gambar/]
  ]) {
    const reply = await compress(name, data);
    assert.equal(reply.result, undefined);
    assert.equal(reply.miss, undefined);
    assert.match(reply.error, reason);
  }
});

test('A real PDF remains eligible even with leading whitespace or an uppercase suffix', async () => {
  const sample = readFileSync(path.join(root, 'assets/Contoh-laporan.pdf'));
  for (const [name, bytes] of [['asli.PDF', sample], ['bukti', Buffer.concat([Buffer.from('\r\n'), sample])]]) {
    const reply = await compress(name, bytes);
    assert.ok(reply.result);
  }
});
