const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

async function fileCrc(blob) {
  let crc = 0xffffffff;
  const reader = blob.stream().getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const byte of value) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    }
  } finally {
    reader.releaseLock();
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip() {
  const body = [];
  const directory = [];
  const maximum = 0xffffffff;
  let offset = 0;
  let directorySize = 0;
  const date = new Date();
  const dosDate = (Math.max(0, Math.min(127, date.getFullYear() - 1980)) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);

  function header(size, fields) {
    const buffer = new ArrayBuffer(size);
    const view = new DataView(buffer);
    for (const [at, value, bits] of fields) {
      if (bits === 32) view.setUint32(at, value, true);
      else view.setUint16(at, value, true);
    }
    return buffer;
  }

  return {
    async add(name, blob) {
      const path = new TextEncoder().encode(name);
      const entrySize = path.length + 46;
      if (directory.length / 2 >= 65534 || path.length > 65535 ||
        offset + 30 + path.length + blob.size + directorySize + entrySize + 22 >= maximum) {
        const error = new Error('ZIP 已达到 4 GB 或文件数量上限。请减少本次选择的照片数量。');
        error.code = 'ZIP_LIMIT';
        throw error;
      }
      const crc = await fileCrc(blob);
      body.push(header(30, [[0, 0x04034b50, 32], [4, 20], [6, 0x0800], [10, dosTime], [12, dosDate],
        [14, crc, 32], [18, blob.size, 32], [22, blob.size, 32], [26, path.length]]), path, blob);
      directory.push(header(46, [[0, 0x02014b50, 32], [4, 20], [6, 20], [8, 0x0800], [12, dosTime], [14, dosDate],
        [16, crc, 32], [20, blob.size, 32], [24, blob.size, 32], [28, path.length], [42, offset, 32]]), path);
      offset += 30 + path.length + blob.size;
      directorySize += entrySize;
    },
    finish() {
      const count = directory.length / 2;
      const end = header(22, [[0, 0x06054b50, 32], [8, count], [10, count], [12, directorySize, 32], [16, offset, 32]]);
      return new Blob([...body, ...directory, end], { type: 'application/zip' });
    },
  };
}
