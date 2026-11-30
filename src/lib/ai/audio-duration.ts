import { aacCoreSampleRate } from './aac-config';
import { ApiError } from '@/lib/http/api-error';
import { AI_AUDIO_BYTES, AI_AUDIO_SECONDS } from '@/lib/http/rate-limit-config';

function invalid(): never { throw new ApiError('재생 시간을 확인할 수 없는 오디오 형식입니다.', 422); }
function wavDuration(b: Buffer): number {
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') return invalid();
  let rate = 0, bytes = 0;
  for (let p = 12; p + 8 <= b.length;) {
    const size = b.readUInt32LE(p + 4), kind = b.toString('ascii', p, p + 4);
    if (p + 8 + size > b.length) return invalid();
    if (kind === 'fmt ' && size >= 16) {
      const format = b.readUInt16LE(p + 8), channels = b.readUInt16LE(p + 10);
      const sampleRate = b.readUInt32LE(p + 12), byteRate = b.readUInt32LE(p + 16);
      const align = b.readUInt16LE(p + 20), bits = b.readUInt16LE(p + 22);
      if (![1,3].includes(format) || !channels || !sampleRate || ![8,16,24,32,64].includes(bits)
        || align !== channels * bits / 8 || byteRate !== sampleRate * align) return invalid();
      rate = sampleRate * align;
    }
    if (kind === 'data') bytes += size;
    p += 8 + size + (size % 2);
  }
  return rate > 0 ? bytes / rate : invalid();
}
type Box = { type: string; body: number; end: number };
function mp4Duration(b: Buffer): number {
  function boxes(start: number, end: number): Box[] {
    const result: Box[] = [];
    for (let p = start; p + 8 <= end;) {
      let size = b.readUInt32BE(p), header = 8;
      const type = b.toString('ascii', p + 4, p + 8);
      if (size === 1) {
        if (p + 16 > end) return invalid();
        size = Number(b.readBigUInt64BE(p + 8)); header = 16;
      } else if (size === 0) size = end - p;
      if (size < header || p + size > end) return invalid();
      result.push({ type, body: p + header, end: p + size }); p += size;
    }
    return result;
  }
  const child = (box: Box, type: string) => boxes(box.body, box.end).find(x => x.type === type);
  const moov = boxes(0,b.length).find(x => x.type === 'moov');
  if (!moov) return invalid();
  let seconds = 0;
  for (const track of boxes(moov.body,moov.end).filter(x => x.type === 'trak')) {
    const mdia = child(track,'mdia'); if (!mdia) continue;
    const handler = child(mdia,'hdlr');
    if (!handler || handler.body+12 > handler.end || b.toString('ascii',handler.body+8,handler.body+12) !== 'soun') continue;
    const mdhd = child(mdia,'mdhd'), minf = child(mdia,'minf');
    const stbl = minf && child(minf,'stbl');
    const stts = stbl && child(stbl,'stts'), stsz = stbl && child(stbl,'stsz'), stsd = stbl && child(stbl,'stsd');
    if (!mdhd || !stts || !stsz || !stsd || mdhd.body+4 > mdhd.end) return invalid();
    const scaleAt = mdhd.body + (b[mdhd.body] === 1 ? 20 : 12);
    if (scaleAt+4 > mdhd.end || stts.body+8 > stts.end || stsz.body+12 > stsz.end || stsd.body+44 > stsd.end) return invalid();
    const scale = b.readUInt32BE(scaleAt), sampleCount = b.readUInt32BE(stsz.body+8);
    const entry = stsd.body+8, codec = b.toString('ascii',entry+4,entry+8);
    const sampleRate = b.readUInt32BE(entry+32) >>> 16;
    if (!scale || !sampleRate || !sampleCount || codec !== 'mp4a' || b.readUInt16BE(entry+16) !== 0) return invalid();
    const entryEnd = entry + b.readUInt32BE(entry);
    if (entryEnd > stsd.end || entryEnd < entry+36) return invalid();
    const esds = boxes(entry+36,entryEnd).find(x => x.type === 'esds');
    if (!esds) return invalid();
    const decoderRate = aacCoreSampleRate(b.subarray(esds.body,esds.end));
    if (sampleRate !== decoderRate.core && sampleRate !== decoderRate.output) return invalid();
    const entries = b.readUInt32BE(stts.body+4);
    if (stts.body+8+entries*8 > stts.end) return invalid();
    let ticks = 0, samples = 0;
    for (let i=0; i<entries; i++) {
      const at = stts.body+8+i*8, count = b.readUInt32BE(at), delta = b.readUInt32BE(at+4);
      ticks += count*delta; samples += count;
    }
    if (samples !== sampleCount) return invalid();
    // Every AAC LC core access unit covers at most1024 core samples.
    // SBR upsamples output without changing duration. Use the ASC core clock.
    seconds = Math.max(seconds, ticks/scale, sampleCount*1024/decoderRate.core);
  }
  return seconds || invalid();
}
function opusPacketSeconds(packet: Buffer): number {
  if (!packet.length) return invalid();
  const config = packet[0] >>> 3, code = packet[0] & 3;
  const frameMs = config >= 16 ? 2.5 * (1 << (config & 3))
    : config >= 12 ? 10 * (1 << (config & 1)) : (config & 3) === 3 ? 60 : 10 * (1 << (config & 3));
  const frames = code === 0 ? 1 : code === 3 ? packet.length > 1 ? packet[1] & 63 : 0 : 2;
  if (!frames || frames * frameMs > 120) return invalid();
  return frames * frameMs / 1000;
}
function mp3Duration(b: Buffer): number {
  let p = 0, seconds = 0, frames = 0;
  if (b.toString('ascii', 0, 3) === 'ID3') {
    if (b.length < 10) return invalid();
    const tagSize = ((b[6] & 127) << 21) | ((b[7] & 127) << 14) | ((b[8] & 127) << 7) | (b[9] & 127);
    p = 10 + tagSize + ((b[5] & 16) ? 10 : 0);
  }
  const v1rates = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
  const v2rates = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
  while (p + 4 <= b.length) {
    if (b.toString('ascii', p, p + 3) === 'TAG' && b.length - p === 128) break;
    const header = b.readUInt32BE(p);
    if ((header >>> 21) !== 2047) return invalid();
    const version = (header >>> 19) & 3, layer = (header >>> 17) & 3;
    const bitrateIndex = (header >>> 12) & 15, sampleIndex = (header >>> 10) & 3;
    if (version === 1 || layer !== 1 || bitrateIndex === 15 || sampleIndex === 3) return invalid();
    const bitrate = (version === 3 ? v1rates : v2rates)[bitrateIndex] * 1000;
    const sampleRate = [44100,48000,32000][sampleIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    if (!bitrate) return invalid();
    const length = Math.floor((version === 3 ? 144 : 72) * bitrate / sampleRate) + ((header >>> 9) & 1);
    if (p + length > b.length) return invalid();
    seconds += (version === 3 ? 1152 : 576) / sampleRate; frames++;
    p += length;
  }
  return frames ? seconds : invalid();
}
type Element = { id: number; start: number; end: number };
function webmDuration(b: Buffer): number {
  function vint(p: number, id: boolean): { value: number; length: number } {
    if (p >= b.length || b[p] === 0) return invalid();
    let length = 1;
    while (length <= 8 && !(b[p] & (128 >>> (length - 1)))) length++;
    if (length > 8 || p + length > b.length) return invalid();
    let value = id ? b[p] : b[p] & ((1 << (8 - length)) - 1);
    for (let i = 1; i < length; i++) value = value * 256 + b[p + i];
    return { value, length };
  }
  function elements(start: number, end: number): Element[] {
    const result: Element[] = [];
    for (let p = start; p < end;) {
      const id = vint(p, true), size = vint(p + id.length, false);
      const body = p + id.length + size.length;
      const unknown = size.value === Math.pow(2, 7 * size.length) - 1;
      let stop = unknown ? end : body + size.value;
      if (unknown && id.value === 0x1f43b675) {
        // Unknown-size Cluster ends at its next Segment-level sibling.
        let at = body;
        const siblings = new Set([0x1f43b675, 0x1549a966, 0x1654ae6b, 0x1c53bb6b, 0x114d9b74, 0x1254c367, 0x1941a469, 0x1043a770]);
        while (at < end) {
          const childId = vint(at, true);
          if (siblings.has(childId.value)) { stop = at; break; }
          const childSize = vint(at + childId.length, false);
          if (childSize.value === Math.pow(2, 7 * childSize.length) - 1) return invalid();
          const next = at + childId.length + childSize.length + childSize.value;
          if (!Number.isSafeInteger(next) || next > end || next <= at) return invalid();
          at = next;
        }
      } else if (unknown && id.value !== 0x18538067) return invalid();
      if (body > end || stop > end || stop < body) return invalid();
      result.push({ id: id.value, start: body, end: stop }); p = stop;
    }
    return result;
  }
  const uint = (e: Element) => {
    if (e.end - e.start > 8) return invalid();
    let value = 0; for (let i = e.start; i < e.end; i++) value = value * 256 + b[i];
    return value;
  };
  const segment = elements(0, b.length).find(e => e.id === 0x18538067);
  if (!segment) return invalid();
  const children = elements(segment.start, segment.end);
  const info = children.find(e => e.id === 0x1549a966);
  let scale = 1_000_000, duration = 0;
  if (info) for (const e of elements(info.start, info.end)) {
    if (e.id === 0x2ad7b1) scale = uint(e);
    if (e.id === 0x4489) duration = e.end - e.start === 8 ? b.readDoubleBE(e.start) : e.end - e.start === 4 ? b.readFloatBE(e.start) : invalid();
  }
  const tracks = children.find(e => e.id === 0x1654ae6b);
  if (!tracks) return invalid();
  const audioTracks = new Set<number>();
  for (const track of elements(tracks.start, tracks.end).filter(e => e.id === 0xae)) {
    const entries = elements(track.start,track.end), number = entries.find(e => e.id === 0xd7);
    const type = entries.find(e => e.id === 0x83), codec = entries.find(e => e.id === 0x86);
    if (type && uint(type) === 2) {
      if (!number || !codec || b.toString('ascii',codec.start,codec.end) !== 'A_OPUS') return invalid();
      audioTracks.add(uint(number));
    }
  }
  let last = 0, blocks = 0, packetSeconds = 0;
  for (const cluster of children.filter(e => e.id === 0x1f43b675)) {
    const entries = elements(cluster.start, cluster.end);
    const time = entries.find(e => e.id === 0xe7);
    const base = time ? uint(time) : 0;
    for (const entry of entries) {
      const block = entry.id === 0xa3 ? entry : entry.id === 0xa0 ? elements(entry.start, entry.end).find(e => e.id === 0xa1) : undefined;
      if (!block) continue;
      const track = vint(block.start, false);
      if (block.start + track.length + 3 > block.end) return invalid();
      if (!audioTracks.has(track.value)) continue;
      const flagsAt = block.start + track.length + 2;
      if (b[flagsAt] & 6) return invalid(); // Unsupported lacing must not bypass packet accounting.
      const packetDuration = opusPacketSeconds(b.subarray(flagsAt+1,block.end));
      packetSeconds += packetDuration;
      last = Math.max(last, (base + b.readInt16BE(block.start + track.length))*scale/1e9 + packetDuration); blocks++;
    }
  }
  // MediaRecorder WebM often omits Duration. Opus packets are at most 120ms;
  // reserve that final packet rather than trusting a browser-supplied duration.
  return blocks ? Math.max(duration * scale / 1e9, last, packetSeconds) : invalid();
}
function oggDuration(b: Buffer): number {
  let p = 0, granule = 0, seconds = 0, opus = false;
  let parts: Buffer[] = [];
  while (p + 27 <= b.length) {
    if (b.toString('ascii', p, p + 4) !== 'OggS') return invalid();
    const segments = b[p + 26], body = p + 27 + segments;
    if (body > b.length) return invalid();
    let at = body;
    for (let i=0;i<segments;i++) {
      const size = b[p+27+i];
      if (at+size > b.length) return invalid();
      parts.push(b.subarray(at,at+size)); at += size;
      if (size < 255) {
        const packet = Buffer.concat(parts); parts = [];
        if (packet.toString('ascii',0,8) === 'OpusHead') opus = true;
        else if (packet.toString('ascii',0,8) !== 'OpusTags') {
          if (!opus) return invalid();
          seconds += opusPacketSeconds(packet);
        }
      }
    }
    const g = b.readBigUInt64LE(p + 6);
    if (g !== BigInt('0xffffffffffffffff')) granule = Math.max(granule, Number(g));
    p = at;
  }
  return opus && !parts.length && seconds ? Math.max(seconds,granule/48000) : invalid();
}
export function validateAudioDuration(buffer: ArrayBuffer): number {
  if (buffer.byteLength > AI_AUDIO_BYTES) throw new ApiError('파일 크기가 25MB를 초과합니다.', 413);
  const b = Buffer.from(buffer);
  if (b.length < 12) return invalid();
  const magic = b.toString('ascii', 0, 4);
  const seconds = magic === 'RIFF' ? wavDuration(b)
    : b.toString('ascii', 4, 8) === 'ftyp' ? mp4Duration(b)
    : magic === 'OggS' ? oggDuration(b)
    : b.readUInt32BE(0) === 0x1a45dfa3 ? webmDuration(b) : mp3Duration(b);
  if (!Number.isFinite(seconds) || seconds <= 0) return invalid();
  if (seconds > AI_AUDIO_SECONDS) throw new ApiError('오디오는 30분 이내로 나누어 주세요.', 422);
  return seconds;
}

