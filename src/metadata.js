const META_FIELDS = [
  ['make', '相机品牌', 'SONY'], ['model', '相机型号', 'ILCE-7M4'],
  ['lens', '镜头', 'FE 24–105mm F4 G OSS'], ['date', '拍摄日期时间', '2026-12-05 16:44:51'],
  ['focal', '焦距（mm）', '50'], ['aperture', '光圈', '4'],
  ['shutter', '快门（秒）', '1/80'], ['iso', 'ISO', '100'],
  ['location', '地理位置', '40.9126° N, 73.1234° W'],
];

function parseTiff(view) {
  if (view.byteLength < 8) return {};
  const byteOrder = view.getUint16(0);
  if (byteOrder !== 0x4949 && byteOrder !== 0x4d4d) return {};
  const little = byteOrder === 0x4949;
  const u16 = position => view.getUint16(position, little);
  const u32 = position => view.getUint32(position, little);
  if (u16(2) !== 42) return {};
  const sizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 9: 4, 10: 8 };

  function directory(start) {
    const tags = new Map();
    if (!start || start > view.byteLength - 2) return tags;
    const count = Math.min(u16(start), Math.floor((view.byteLength - start - 2) / 12));
    for (let index = 0; index < count; index++) {
      const p = start + 2 + index * 12;
      const type = u16(p + 2);
      const n = u32(p + 4);
      const bytes = sizes[type] * n;
      if (!bytes || n > 8192) continue;
      const startValue = bytes > 4 ? u32(p + 8) : p + 8;
      if (startValue > view.byteLength - bytes) continue;
      let value;
      if (type === 2) {
        const data = new Uint8Array(view.buffer, view.byteOffset + startValue, n);
        value = new TextDecoder().decode(data).split('\0')[0].trim();
      } else {
        const values = [];
        for (let k = 0; k < Math.min(3, n); k++) {
          const v = startValue + k * sizes[type];
          const signed = at => view.getInt32(at, little);
          const number = { 1: () => view.getUint8(v), 3: () => u16(v), 4: () => u32(v),
            5: () => u32(v) / u32(v + 4), 9: () => signed(v), 10: () => signed(v) / signed(v + 4) };
          values.push(number[type]());
        }
        value = n === 1 ? values[0] : values;
      }
      tags.set(u16(p), value);
    }
    return tags;
  }

  const main = directory(u32(4));
  const exif = directory(main.get(0x8769));
  const gps = directory(main.get(0x8825));
  const scalar = value => Array.isArray(value) ? value[0] : value;
  const number = value => Number.isFinite(value) ? String(+value.toFixed(3)) : '';
  const exposure = exif.get(0x829a);
  const reciprocal = Math.round(1 / exposure);
  const seconds = exposure > 0 && exposure < 1 && Math.abs(exposure * reciprocal - 1) < 0.008
    ? `1/${reciprocal}` : number(exposure);

  function coordinate(tag, refTag, directions, maximum) {
    const parts = gps.get(tag);
    const direction = gps.get(refTag)?.toUpperCase?.();
    if (!Array.isArray(parts) || parts.length !== 3 || !directions.includes(direction ?? 'x')) return '';
    const degrees = parts[0] + parts[1] / 60 + parts[2] / 3600;
    return Number.isFinite(degrees) && degrees >= 0 && degrees <= maximum ? `${degrees.toFixed(5)}° ${direction}` : '';
  }

  const latitude = coordinate(2, 1, ['N', 'S'], 90);
  const longitude = coordinate(4, 3, ['E', 'W'], 180);
  const result = {
    make: main.get(0x010f), model: main.get(0x0110), lens: exif.get(0xa434),
    date: exif.get(0x9003) || exif.get(0x9004) || main.get(0x0132),
    focal: number(exif.get(0x920a)), aperture: number(exif.get(0x829d)), shutter: seconds,
    iso: number(scalar(exif.get(0x8833) || exif.get(0x8827) || exif.get(0x8832))),
    location: latitude && longitude ? `${latitude}, ${longitude}` : '',
  };
  return Object.fromEntries(Object.entries(result).filter(([, value]) => typeof value === 'string' && value));
}

async function readMetadata(file) {
  const ascii = (view, p, n) => String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + p, n));
  const prefix = new DataView(await file.slice(0, 128 * 1024).arrayBuffer());
  async function read(offset, size) {
    if (offset < 0 || size < 0 || offset + size > file.size) return null;
    if (offset + size <= prefix.byteLength) return new DataView(prefix.buffer, offset, size);
    return new DataView(await file.slice(offset, offset + size).arrayBuffer());
  }
  async function exif(offset, size) {
    if (size < 8 || size > 8 * 1024 ** 2) return {};
    const data = await read(offset, size);
    if (!data) return {};
    return ascii(data, 0, 6) === 'Exif\0\0'
      ? parseTiff(new DataView(data.buffer, data.byteOffset + 6, data.byteLength - 6)) : parseTiff(data);
  }

  if (prefix.byteLength < 12) return {};
  const start = prefix.getUint16(0);
  if (start === 0x4949 || start === 0x4d4d) return exif(0, Math.min(file.size, 8 * 1024 ** 2));
  if (start === 0xffd8) {
    let offset = 2;
    while (offset < Math.min(file.size - 3, 8 * 1024 ** 2)) {
      const segment = await read(offset, 4);
      if (segment.getUint8(0) !== 0xff) break;
      const marker = segment.getUint8(1);
      if (marker === 0xff) { offset++; continue; }
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
      const length = segment.getUint16(2);
      if (length < 2 || offset + length + 2 > file.size) break;
      if (marker === 0xe1 && length >= 16) {
        const signature = await read(offset + 4, 6);
        if (ascii(signature, 0, 6) === 'Exif\0\0') return exif(offset + 4, length - 2);
      }
      offset += length + 2;
    }
    return {};
  }

  const png = prefix.getUint32(0) === 0x89504e47 && prefix.getUint32(4) === 0x0d0a1a0a;
  const webp = ascii(prefix, 0, 4) === 'RIFF' && ascii(prefix, 8, 4) === 'WEBP';
  if (!png && !webp) return {};
  let offset = png ? 8 : 12;
  for (let chunks = 0; chunks < 12_000 && offset + 8 <= file.size; chunks++) {
    const header = await read(offset, 8);
    const type = ascii(header, png ? 4 : 0, 4);
    const length = header.getUint32(png ? 0 : 4, webp);
    if (type === (png ? 'eXIf' : 'EXIF')) return exif(offset + 8, length);
    if (type === 'IEND') break;
    offset += length + (png ? 12 : 8 + length % 2);
  }
  return {};
}
