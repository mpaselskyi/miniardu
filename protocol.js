const crcExtra = new Map([
  [0, 50], [1, 124], [20, 214], [21, 159], [22, 220], [23, 168], [24, 24], [27, 144], [30, 39],
  [35, 244], [36, 222], [66, 148], [65, 118], [76, 152], [77, 143], [100, 175], [110, 84], [126, 220], [132, 85], [147, 154],
  [173, 83], [191, 92], [192, 36], [253, 83], [11030, 144], [11031, 133], [11032, 85],
]);

if (typeof mavFields !== 'undefined') {
  for (const [id,definition] of Object.entries(mavFields)) crcExtra.set(Number(id),definition[1]);
}

function checksum(bytes, extra) {
  let crc = 65535;
  for (const byte of [...bytes, extra]) {
    let t = byte ^ (crc & 255);
    t ^= (t << 4) & 255;
    crc = ((crc >>> 8) ^ (t << 8) ^ (t << 3) ^ (t >>> 4)) & 65535;
  }
  return crc;
}

function frame(id, payload, seq, v2) {
  let length = payload.length;
  while (v2 && length > 1 && payload[length - 1] === 0) length--;
  const header = v2 ? [253, length, 0, 0, seq, 255, 190, id & 255, id >>> 8, id >>> 16]
    : [254, length, seq, 255, 190, id];
  const bytes = new Uint8Array(header.length + length + 2);
  bytes.set(header);
  bytes.set(payload.subarray(0, length), header.length);
  const crc = checksum(bytes.subarray(1, -2), crcExtra.get(id));
  bytes.set([crc & 255, crc >>> 8], bytes.length - 2);
  return bytes;
}

class PacketReader {
  pending = new Uint8Array();

  push(chunk) {
    const bytes = new Uint8Array(this.pending.length + chunk.length);
    bytes.set(this.pending);
    bytes.set(chunk, this.pending.length);
    const messages = [];
    let offset = 0;
    while (offset < bytes.length) {
      const v2 = bytes[offset] === 253;
      if (!v2 && bytes[offset] !== 254) { offset++; continue; }
      const header = v2 ? 10 : 6;
      if (offset + header > bytes.length) break;
      const length = bytes[offset + 1];
      const end = offset + header + length;
      const tail = end + 2 + (v2 && (bytes[offset + 2] & 1) ? 13 : 0);
      if (tail > bytes.length) break;
      const id = v2 ? bytes[offset + 7] | bytes[offset + 8] << 8 | bytes[offset + 9] << 16 : bytes[offset + 5];
      const extra = crcExtra.get(id);
      if (extra !== undefined) {
        if (checksum(bytes.subarray(offset + 1, end), extra) !== (bytes[end] | bytes[end + 1] << 8)) {
          offset++;
          continue;
        }
        const payload = new Uint8Array(255);
        payload.set(bytes.subarray(offset + header, end));
        messages.push({ id, v2, length, seq:bytes[offset+(v2?4:2)], sys: bytes[offset + (v2 ? 5 : 3)], comp: bytes[offset + (v2 ? 6 : 4)],
          payload, data: new DataView(payload.buffer) });
      }
      offset = tail;
    }
    this.pending = bytes.slice(offset);
    return messages;
  }
}

const encode = new TextEncoder();
const decode = new TextDecoder();
const textAt = bytes => decode.decode(bytes).split('\0')[0];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function command(board, id, params) {
  const bytes = new Uint8Array(33);
  const data = new DataView(bytes.buffer);
  params.forEach((value, i) => data.setFloat32(4 * i, value, true));
  data.setUint16(28, id, true);
  bytes.set([board.sys, board.comp], 30);
  return bytes;
}

function parseParams(text) {
  const params = new Map();
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.split('#')[0].trim();
    if (!line) continue;
    const fields = line.split('\t');
    const pair = fields.length >= 5 ? fields.slice(2, 4) : line.split(/\s*[,=]\s*|\s+/);
    const [name, value] = pair;
    const parsed = Number(value);
    const number = Math.fround(parsed);
    if (Number.isInteger(parsed) && parsed!==number)
      throw new Error('Рядок '+(index+1)+' · число неможливо передати без втрати точності.');
    if (pair.length !== 2 || !/^[A-Z][A-Z0-9_]{0,15}$/.test(name) ||
        !/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(value) ||
        !Number.isFinite(number) || params.has(name)) {
      throw new Error(`Перевір параметр у рядку ${index + 1}.`);
    }
    params.set(name, number);
  }
  if (!params.size) throw new Error('У файлі немає параметрів.');
  return params;
}

function compareParams(reference, actual) {
  const diff = [];
  let equal = 0;
  for (const name of [...new Set([...reference.keys(), ...actual.keys()])].sort()) {
    const a = reference.get(name);
    const b = actual.get(name);
    if (a === b) equal++;
    else diff.push([name, a, b, a === undefined ? 'Тільки на борту' : b === undefined ? 'Тільки у файлі' : 'Відрізняється']);
  }
  return { diff, equal };
}

function uartStats(text) {
  if (!text.startsWith('UARTV1')) throw new Error('Невідомий формат статистики UART.');
  const ports = new Map();
  for (const line of text.split('\n')) {
    const match = /^(SERIAL\d+|IOMCU)\s+(\S+).*?TXBD=\s*(\d+)\s+RXBD=\s*(\d+)\s+RXDRP=\s*(\d+)/.exec(line);
    if (match) ports.set(match[1], { device: match[2], tx: +match[3] / 10000, rx: +match[4] / 10000, dropped: +match[5] });
  }
  if (!ports.size) throw new Error('Прошивка не повернула лічильники UART.');
  return ports;
}

function detectUart(bytes) {
  const counts = [0, 0, 0, 0, 0, 0, 0, 0];
  function crc8(start, end, poly = 213) {
    let crc = 0;
    for (const byte of bytes.subarray(start,end)) {
      crc ^= byte;
      for (let k=0; k<8; k++) crc = ((crc << 1) ^ (crc & 128 ? poly : 0)) & 255;
    }
    return crc;
  }
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 36 && bytes[i + 1] === 71) {
      let end = i + 1;
      let crc = 0;
      while (end < bytes.length && end - i < 100 && bytes[end] !== 42 && bytes[end] !== 13) crc ^= bytes[end++];
      if (bytes[end] === 42 && crc.toString(16).padStart(2, '0') === decode.decode(bytes.slice(end + 1, end + 3)).toLowerCase()) counts[0]++;
    }
    if (bytes[i] === 181 && bytes[i + 1] === 98 && i + 8 <= bytes.length) {
      const end = i + 6 + (bytes[i + 4] | bytes[i + 5] << 8);
      if (end + 2 > bytes.length) continue;
      let a = 0, b = 0;
      for (let p = i + 2; p < end; p++) { a = (a + bytes[p]) & 255; b = (b + a) & 255; }
      if (bytes[end] === a && bytes[end + 1] === b) counts[1]++;
    }
    const left = bytes.length-i;
    if (bytes[i] === 36 && [60,62].includes(bytes[i+2])) {
      let fn = -1;
      if (bytes[i+1] === 77 && left >= 6 + bytes[i+3]) {
        const end = i+5+bytes[i+3];
        const sum = bytes.subarray(i+3,end).reduce((a,b) => a^b,0);
        if (sum === bytes[end]) fn = bytes[i+4];
      } else if (bytes[i+1] === 88 && left >= 9) {
        const end = i+8+(bytes[i+6] | bytes[i+7]<<8);
        if (end < bytes.length && crc8(i+3,end) === bytes[end]) fn = bytes[i+4] | bytes[i+5]<<8;
      }
      if (fn >= 0) counts[fn === 182 ? 3 : fn === 0x1f02 ? 4 : 2]++;
    }
    const length = bytes[i+1];
    if ([0xc8,0xea,0xee].includes(bytes[i]) && length >= 3 && length <= 62 && left >= length+2 &&
        crc8(i+2,i+length+1) === bytes[i+length+1]) counts[5]++;
    if (left >= 32 && bytes[i] === 32 && bytes[i+1] === 64) {
      const sum = bytes.subarray(i,i+30).reduce((a,b)=>a-b,65535);
      if (sum === (bytes[i+30] | bytes[i+31]<<8)) counts[6]++;
    }
    if (left >= 50 && bytes[i] === 15 && bytes[i+24] === 0 && bytes[i+25] === 15 && bytes[i+49] === 0) counts[7]++;
  }
  for (let i=0; i+30<=bytes.length; i++) {
    if ([0,10,20].every(n => {
      const pos = i+n;
      return bytes[pos] < 180 && bytes[pos+1]+bytes[pos+2] > 0 &&
        crc8(pos,pos+9,7) === bytes[pos+9];
    })) return 'Ймовірно ESC BLHeli';
  }
  counts.push(new PacketReader().push(bytes).length);
  const maximum = Math.max(...counts);
  const names = ['GPS NMEA','GPS UBX','MSP','MSP DisplayPort','MSP Optical Flow','CRSF / ELRS','iBUS','Ймовірно SBUS','MAVLink'];
  return maximum >= 2 ? names[counts.indexOf(maximum)] : '';
}
