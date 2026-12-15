class BoardLink {
  parser = new PacketReader();
  pending = new Set();
  sequence = 0;
  ftpSequence = 0;
  closed = false;
  board = null;
  heartbeat = 0;

  constructor(port, onMessage, onLost) {
    this.port = port;
    this.reader = port.readable.getReader();
    this.writer = port.writable.getWriter();
    this.onMessage = onMessage;
    this.onLost = onLost;
    this.reading = this.read();
  }

  get online() { return !this.closed && this.board && performance.now() - this.heartbeat < 3600; }

  async read() {
    try {
      while (!this.closed) {
        const { value, done } = await this.reader.read();
        if (done) break;
        for (const message of this.parser.push(value)) {
          window.mavInspector?.receive(message);
          if (message.id === 0 && message.comp === 1 && message.sys && message.payload[5] === 3 &&
              (!this.board || this.board.sys === message.sys)) {
            this.board = message;
            this.heartbeat = performance.now();
          }
          if (message.sys !== this.board?.sys || message.comp !== this.board.comp) continue;
          for (const receive of this.pending) receive(message);
          this.onMessage(message);
        }
      }
    } catch (error) {
      if (!this.closed) this.onLost(error);
    } finally {
      this.reader.releaseLock();
      if (!this.closed) this.onLost();
    }
  }

  async send(id, payload) {
    if (!this.online) throw new Error('Немає свіжого HEARTBEAT від борта.');
    await this.writer.write(frame(id, payload, this.sequence++ & 255, this.board.v2));
  }

  async close() {
    this.closed = true;
    await this.reader.cancel().catch(() => {});
    await this.reading;
    this.writer.releaseLock();
    await this.port.close().catch(() => {});
  }

  request(id, payload, match, timeout = 1400) {
    return new Promise((resolve, reject) => {
      const finish = (error, message) => {
        clearTimeout(timer);
        this.pending.delete(receive);
        if (error) reject(error);
        else resolve(message);
      };
      const receive = message => { if (match(message)) finish(null, message); };
      const timer = setTimeout(() => finish(new Error('Борт не відповів на запит.')), timeout);
      this.pending.add(receive);
      this.send(id, payload).catch(finish);
    });
  }

  async cmd(id, params) {
    return this.request(76, command(this.board, id, params), message =>
      message.id === 77 && message.data.getUint16(0, true) === id &&
      (!message.payload[8] || message.payload[8] === 255) &&
      (!message.payload[9] || message.payload[9] === 190));
  }

  async requestParameter(name) {
    const request = new Uint8Array(20);
    request.set([255,255,this.board.sys,this.board.comp]);
    request.set(encode.encode(name),4);
    await this.send(20,request);
  }

  async parameters(progress, publish) {
    const values = new Map();
    let count = 0;
    let changed = performance.now();
    const receive = message => {
      if (message.id !== 22) return;
      const index = message.data.getUint16(6, true);
      const total = message.data.getUint16(4, true);
      const name = textAt(message.payload.subarray(8, 24));
      if (!name || !total || total > 32768) return;
      const param = { name, value: message.data.getFloat32(0, true), type: message.payload[24] };
      if (index === 65535) {
        publish?.(param);
        return;
      }
      if (index >= total) return;
      if (total !== count) { values.clear(); count = total; }
      if (!values.has(index)) changed = performance.now();
      values.set(index, param);
      publish?.(param);
    };
    const wait = async (idle, timeout) => {
      const start = performance.now();
      while ((!count || values.size < count) && performance.now() - start < timeout &&
          performance.now() - Math.max(changed, start) < idle) {
        if (!this.online) throw new Error('Зв’язок перервався під час зчитування.');
        progress(values.size, count);
        await sleep(130);
      }
    };
    this.pending.add(receive);
    try {
      for (let attempt = 0; attempt < 2 && !count; attempt++) {
        await this.send(21, Uint8Array.of(this.board.sys, this.board.comp));
        await wait(3000, 90000);
      }
      for (let attempt = 0; attempt < 2 && values.size < count; attempt++) {
        for (let index = 0, retries = 0; index < count && retries < 256; index++) {
          if (values.has(index)) continue;
          await this.send(20, Uint8Array.of(index & 255, index >>> 8, this.board.sys, this.board.comp, ...new Uint8Array(16)));
          retries++;
          await sleep(25);
        }
        await wait(1800, 5000);
      }
      if (!count || values.size !== count) throw new Error(`Отримано ${values.size} із ${count || '?'} параметрів. Повтори зчитування.`);
      return new Map([...values.values()].map(param => [param.name, param]));
    } finally {
      this.pending.delete(receive);
    }
  }

  async setParam(param, value) {
    const bytes = new Uint8Array(23);
    new DataView(bytes.buffer).setFloat32(0, value, true);
    bytes.set([this.board.sys, this.board.comp], 4);
    bytes.set(encode.encode(param.name), 6);
    bytes[22] = param.type;
    const readback = await this.request(23, bytes, msg => msg.id === 22 &&
      textAt(msg.payload.subarray(8, 24)) === param.name &&
      (msg.data.getUint16(6,true) === 65535 || msg.data.getFloat32(0,true) === value), 2300);
    return readback.data.getFloat32(0, true);
  }

  async ftp(op, session, offset, size, data = new Uint8Array()) {
    const sequence = this.ftpSequence++ & 65535;
    const payload = new Uint8Array(254);
    const view = new DataView(payload.buffer);
    payload.set([0, this.board.sys, this.board.comp, sequence & 255, sequence >>> 8, session, op, size]);
    view.setUint32(11, offset, true);
    payload.set(data, 15);
    const match = message => message.id === 110 && message.payload[8] === op &&
      message.data.getUint16(3, true) === ((sequence + 1) & 65535) &&
      (message.payload[1] === 255 || message.payload[1] === 0) &&
      (message.payload[2] === 190 || message.payload[2] === 0);
    let reply;
    try { reply = await this.request(110, payload, match); }
    catch { reply = await this.request(110, payload, match); }
    if (reply.payload[6] !== 128) {
      if (op === 5 && reply.payload[6] === 129 && reply.payload[15] === 6) return null;
      throw new Error(`MAVFTP: код ${reply.payload[15]}.`);
    }
    return reply;
  }

  async uart() {
    const path = encode.encode('@SYS/uarts.txt\0');
    const opened = await this.ftp(4, 0, 0, path.length, path);
    const session = opened.payload[5];
    const size = opened.data.getUint32(15, true);
    try {
      // ArduPilot's sysfs often reports a placeholder size. Read until EOF.
      const bytes = new Uint8Array(16384);
      let offset = 0;
      while (offset < bytes.length) {
        const part = await this.ftp(5, session, offset, Math.min(239, bytes.length - offset));
        if (!part) return uartStats(decode.decode(bytes.subarray(0, offset)));
        const length = part.payload[7];
        if (!length || length > 239 || length > bytes.length - offset) throw new Error('Некоректний блок статистики UART.');
        bytes.set(part.payload.subarray(15, 15 + length), offset);
        offset += length;
        if (offset === size || length < 239) return uartStats(decode.decode(bytes.subarray(0, offset)));
      }
      throw new Error('Неочікуваний розмір статистики UART.');
    } finally {
      await this.ftp(1, session, 0, 0).catch(() => {});
    }
  }
}
async function openUdp(portNumber) {
  const headers = { 'X-Mini': location.hash.slice(1) };
  async function exchange(path, body) {
    const response = await fetch('/' + path, {method: 'POST', headers, body});
    if (response.status === 423) throw new Error('Не вдалося відкрити UDP ' + portNumber + '. Відключи попередню сесію або перевір порт.');
    if (!response.ok) throw new Error('Помилка UDP. Перевір локальний порт і перезапусти udp.py.');
    return response;
  }
  headers['X-Session'] = await (await exchange('open', portNumber)).text();
  let closed = false;
  return {
    readable: new ReadableStream({
      async pull(controller) {
        const response = await exchange('read');
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (!closed && bytes.length) controller.enqueue(bytes);
      },
      cancel() { closed = true; },
    }),
    writable: new WritableStream({write: bytes => exchange('send', bytes)}),
    close: () => exchange('close'),
  };
}
