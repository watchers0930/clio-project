import { ApiError } from '@/lib/http/api-error';
function invalid(): never { throw new ApiError('AAC 설정을 검증할 수 없는 오디오입니다.', 422); }
/** Read the decoder's AudioSpecificConfig, not the container's claimed clock. */
export function aacCoreSampleRate(esds: Buffer): { core: number; output: number } {
  function descriptor(at: number, end: number, expected: number) {
    if (at >= end || esds[at++] !== expected) return invalid();
    let size = 0, finished = false;
    for (let i=0;i<4;i++) {
      if (at >= end) return invalid();
      const value = esds[at++]; size = size * 128 + (value & 127);
      if (!(value & 128)) { finished = true; break; }
    }
    if (!finished || at+size > end) return invalid();
    return { start: at, end: at+size };
  }
  const es = descriptor(4,esds.length,3);
  if (es.start+3 > es.end) return invalid();
  const flags = esds[es.start+2]; let at = es.start+3;
  if (flags & 128) at += 2;
  if (flags & 64) { if (at >= es.end) return invalid(); at += 1+esds[at]; }
  if (flags & 32) at += 2;
  const decoder = descriptor(at,es.end,4);
  if (decoder.start+13 > decoder.end || esds[decoder.start] !== 0x40) return invalid();
  const config = descriptor(decoder.start+13,decoder.end,5);
  let bit = config.start*8;
  const read = (count: number) => {
    if (bit+count > config.end*8) return invalid();
    let result = 0;
    for (let i=0;i<count;i++,bit++) result = result*2+((esds[Math.floor(bit/8)] >>> (7-bit%8)) & 1);
    return result;
  };
  const objectType = () => { const type = read(5); return type === 31 ? 32+read(6) : type; };
  const frequency = () => {
    const index = read(4);
    const value = index === 15 ? read(24) : [96000,88200,64000,48000,44100,32000,24000,22050,16000,12000,11025,8000,7350][index];
    if (!value || value > 192000) return invalid();
    return value;
  };
  let type = objectType();
  const core = frequency(), channels = read(4);
  if (!channels || channels > 7) return invalid();
  let output = core;
  if (type === 5 || type === 29) { output = frequency(); type = objectType(); }
  if (type !== 2) return invalid(); // AAC LC core; unsupported profiles fail before STT.
  return { core, output };
}

