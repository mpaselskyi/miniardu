async function loadApj(file) {
  if (file.size > 32 * 1024 * 1024) throw new Error('Завеликий файл .apj.');
  const apj = JSON.parse(await file.text());
  if (!['APJFWv1', 'PX4FWv1'].includes(apj.magic) || !Number.isInteger(apj.board_id) ||
      apj.board_id <= 0 || !apj.image) throw new Error('Некоректний файл .apj.');
  if (apj.extf_image || apj.extf_image_size) throw new Error('Ця збірка потребує запису у зовнішню flash.');
  const compressed = Uint8Array.from(atob(apj.image), byte => byte.charCodeAt(0));
  const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 16 * 1024 * 1024) throw new Error('Розпакований розмір прошивки перевищує 16 МіБ.');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!size || (apj.image_size !== undefined && apj.image_size !== size)) throw new Error('Розмір image у .apj не збігається.');
  const image = new Uint8Array(Math.ceil(size / 4) * 4).fill(255);
  let offset = 0;
  for (const chunk of chunks) { image.set(chunk, offset); offset += chunk.length; }
  return { board: apj.board_id, image, name: file.name };
}

function flashCrc(image, flashSize) {
  let crc = 0;
  for (let i = 0; i < flashSize; i++) {
    crc ^= i < image.length ? image[i] : 255;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return crc >>> 0;
}

async function programApj(port, firmware, confirm, progress) {
  await port.open({ baudRate: 115200, bufferSize: 16384 });
  const reader = port.readable.getReader();
  const writer = port.writable.getWriter();
  const queue = [];
  let lost = false;
  const receiving = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const byte of value) queue.push(byte);
        if (queue.length > 65536) break;
      }
    } catch { /* Disconnect is reported by the next bootloader exchange. */ }
    finally { lost = true; }
  })();
  async function exchange(command, bytes = 0, timeout = 2000) {
    await writer.write(Uint8Array.from([...command, 0x20]));
    const until = performance.now() + timeout;
    while (queue.length < bytes + 2 && !lost && performance.now() < until) await sleep(10);
    if (queue.length < bytes + 2) throw new Error('Bootloader не відповів. Перевір, що вибрано його COM-порт.');
    const response = Uint8Array.from(queue.splice(0, bytes + 2));
    if (response[bytes] !== 0x12 || response[bytes + 1] !== 0x10) throw new Error('Bootloader відхилив запит.');
    return bytes === 4 ? new DataView(response.buffer).getUint32(0, true) : undefined;
  }
  try {
    progress(0, 'Шукаю bootloader…');
    let synced = false;
    for (let attempt = 0; attempt < 4 && !synced && !lost; attempt++) {
      queue.length = 0;
      try { await exchange([0x21], 0, 350); synced = true; }
      catch { /* A USB bootloader may still be starting. */ }
    }
    if (!synced) throw new Error('Bootloader не знайдено. Повтори після переходу плати в bootloader.');
    const revision = await exchange([0x22, 1], 4);
    if (revision < 3 || revision > 5) throw new Error(`Версія протоколу bootloader ${revision} не підтримується.`);
    const board = await exchange([0x22, 2], 4);
    const size = await exchange([0x22, 4], 4);
    if (board !== firmware.board) throw new Error(`ID плати ${board}, ID у прошивці ${firmware.board}. Стирання не починалось.`);
    if (size < firmware.image.length || size > 16 * 1024 * 1024 || size % 4) throw new Error('Прошивка не вміщується або bootloader повернув некоректний розмір flash.');
    if (!confirm(board)) return false;
    progress(0, 'Стираю область прошивки…');
    await exchange([0x23], 0, 25000);
    for (let offset = 0; offset < firmware.image.length; offset += 252) {
      const part = firmware.image.subarray(offset, offset + 252);
      await exchange([0x27, part.length, ...part]);
      if (offset % (252 * 16) === 0) progress(95 * offset / firmware.image.length, 'Записую прошивку…');
    }
    progress(96, 'Перевіряю CRC…');
    if (await exchange([0x29], 4, 7000) !== flashCrc(firmware.image, size)) {
      throw new Error('CRC не збігся. Bootloader залишено активним для повторного запису.');
    }
    await writer.write(Uint8Array.of(0x30, 0x20)).catch(() => {});
    progress(100, 'Записано. CRC збігся. Підключись до ArduPilot після перезавантаження.');
    return true;
  } finally {
    await reader.cancel().catch(() => {});
    await receiving;
    reader.releaseLock();
    writer.releaseLock();
    await port.close().catch(() => {});
  }
}
