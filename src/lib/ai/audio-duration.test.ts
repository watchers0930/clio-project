import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAudioDuration } from './audio-duration';
import { ApiError } from '@/lib/http/api-error';
function wav(seconds: number) {
  const b = Buffer.alloc(44 + seconds * 100);
  b.write('RIFF',0); b.writeUInt32LE(b.length - 8,4); b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(1,22);
  b.writeUInt32LE(100,24); b.writeUInt32LE(100,28); b.writeUInt16LE(1,32); b.writeUInt16LE(8,34);
  b.write('data',36); b.writeUInt32LE(seconds * 100,40);
  return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength) as ArrayBuffer;
}
test('valid audio duration is read from bytes and capped at 30 minutes', () => {
  assert.equal(validateAudioDuration(wav(60)),60);
  assert.equal(validateAudioDuration(wav(1800)),1800);
  assert.throws(() => validateAudioDuration(wav(1801)), (e: unknown) => e instanceof ApiError && e.status === 422);
});
test('unknown, truncated and oversized audio are rejected before provider calls', () => {
  assert.throws(() => validateAudioDuration(new ArrayBuffer(12)), (e: unknown) => e instanceof ApiError && e.status === 422);
  const truncated = wav(10).slice(0,50);
  assert.throws(() => validateAudioDuration(truncated));
  assert.throws(() => validateAudioDuration(new ArrayBuffer(25 * 1024 * 1024 + 1)), (e: unknown) => e instanceof ApiError && e.status === 413);
});


test('forged WAV byteRate cannot disguise overlong audio', () => {
  const buffer = wav(1801), b = Buffer.from(buffer);
  b.writeUInt32LE(200,28);
  assert.throws(() => validateAudioDuration(buffer), (e: unknown) => e instanceof ApiError && e.status === 422);
});

function box(type: string, body: Buffer) {
  const b = Buffer.alloc(body.length+8); b.writeUInt32BE(b.length,0); b.write(type,4); body.copy(b,8); return b;
}
function mp4(samples: number, asc = Buffer.from([0x11,0x90])) {
  const mdhd = Buffer.alloc(24); mdhd.writeUInt32BE(48000,12);
  const hdlr = Buffer.alloc(12); hdlr.write('soun',8);
  const stts = Buffer.alloc(16); stts.writeUInt32BE(1,4); stts.writeUInt32BE(samples,8); stts.writeUInt32BE(1024,12);
  const stsz = Buffer.alloc(12); stsz.writeUInt32BE(samples,8);
  const config = Buffer.concat([Buffer.from([5,asc.length]),asc]);
  const decoder = Buffer.concat([Buffer.from([4,13+config.length,0x40]),Buffer.alloc(12),config]);
  const descriptor = Buffer.concat([Buffer.alloc(4),Buffer.from([3,3+decoder.length,0,1,0]),decoder]);
  const esds = box('esds',descriptor);
  const entry = Buffer.alloc(36); entry.writeUInt32BE(36+esds.length,0); entry.write('mp4a',4); entry.writeUInt32BE(48000*65536,32);
  const stsd = Buffer.alloc(8); stsd.writeUInt32BE(1,4);
  const stbl = box('stbl',Buffer.concat([box('stts',stts),box('stsz',stsz),box('stsd',Buffer.concat([stsd,entry,esds]))]));
  const mdia = box('mdia',Buffer.concat([box('mdhd',mdhd),box('hdlr',hdlr),box('minf',stbl)]));
  const file = Buffer.concat([box('ftyp',Buffer.from('isom')),box('moov',box('trak',mdia))]);
  return file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength) as ArrayBuffer;
}
test('MP4 uses actual sample table bounds instead of movie duration metadata', () => {
  assert.equal(validateAudioDuration(mp4(480)),10.24);
  assert.throws(() => validateAudioDuration(mp4(90_000)), (e: unknown) => e instanceof ApiError && e.status === 422);
});
test('MP3 frame headers yield duration without trusting filename or ID3 duration tags', () => {
  const b = Buffer.alloc(417); b.writeUInt32BE(0xfffb9000,0);
  assert.equal(validateAudioDuration(b.buffer),1152/44100);
});
function ebml(id: number[], body: Buffer) {
  const n = body.length;
  const size = n<127 ? Buffer.from([128+n]) : n<16383 ? Buffer.from([64+(n>>>8),n&255]) : Buffer.from([32+(n>>>16),(n>>>8)&255,n&255]);
  return Buffer.concat([Buffer.from(id),size,body]);
}
function webm(packets: number, unknownClusters = false) {
  const header = ebml([0x1a,0x45,0xdf,0xa3],Buffer.alloc(0));
  const track = ebml([0xae],Buffer.concat([ebml([0xd7],Buffer.from([1])),ebml([0x83],Buffer.from([2])),ebml([0x86],Buffer.from('A_OPUS'))]));
  const tracks = ebml([0x16,0x54,0xae,0x6b],track);
  const block = ebml([0xa3],Buffer.from([0x81,0,0,0,0xf8,0xff,0xfe]));
  const cluster = ebml([0x1f,0x43,0xb6,0x75],Buffer.concat([ebml([0xe7],Buffer.from([0])),...Array.from({length:packets},()=>block)]));
  let clusters = cluster;
  if (unknownClusters) {
    const unknown = (body: Buffer) => Buffer.concat([Buffer.from([0x1f,0x43,0xb6,0x75,0x01,0xff,0xff,0xff,0xff,0xff,0xff,0xff]),body]);
    const half = Math.floor(packets/2);
    const body = (n: number) => Buffer.concat([ebml([0xe7],Buffer.from([0])),...Array.from({length:n},()=>block)]);
    clusters = Buffer.concat([unknown(body(half)),unknown(body(packets-half))]);
  }
  const file = Buffer.concat([header,ebml([0x18,0x53,0x80,0x67],Buffer.concat([tracks,clusters]))]);
  return file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength) as ArrayBuffer;
}
test('WebM Opus packet durations prevent forged zero timestamps bypassing 30 minutes', () => {
  assert.ok(Math.abs(validateAudioDuration(webm(20))-0.4)<0.000001);
  assert.throws(()=>validateAudioDuration(webm(93_000)), (e: unknown) => e instanceof ApiError && e.status===422);
});


test('MP4 container clock must match the decoder AAC AudioSpecificConfig', () => {
  assert.throws(() => validateAudioDuration(mp4(90_000,Buffer.from([0x15,0x88]))), (e: unknown) => e instanceof ApiError && e.status === 422);
});

test('unknown-size sibling Clusters all contribute Opus packets, even with zero timestamps', () => {
  assert.ok(Math.abs(validateAudioDuration(webm(40,true))-0.8)<0.000001);
  // Each Cluster is shorter than 30 minutes; combined audio exceeds it.
  assert.throws(()=>validateAudioDuration(webm(93_000,true)), (e: unknown) => e instanceof ApiError && e.status===422);
});
