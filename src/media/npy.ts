import { AppError } from '@/core/errors';

export interface NumberArray {
  name: string;
  shape: number[];
  /** Name as in NumPy, for example uint8. */
  type: string;
  /** Null for texts. */
  numbers: ArrayLike<number> | null;
  texts: string[] | null;
}

function half(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 31;
  const part = bits & 1023;
  if (exponent === 0) return sign * part * 2 ** -24;
  if (exponent === 31) return part ? NaN : sign * Infinity;
  return sign * (1 + part / 1024) * 2 ** (exponent - 15);
}

/** Reads one NumPy .npy file. */
export function parseNpy(name: string, buffer: ArrayBuffer): NumberArray {
  const refuse = (why: string) => new AppError('unsupported', `The array "${name}" ${why}`);
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 12 || String.fromCharCode(...bytes.subarray(0, 6)) !== '\x93NUMPY') throw new AppError('invalid-input', `"${name}" is not a NumPy file, or it is damaged.`);
  const view = new DataView(buffer);
  const wide = bytes[6]! >= 2;
  const headerAt = wide ? 12 : 10;
  const start = headerAt + (wide ? view.getUint32(8, true) : view.getUint16(8, true));
  const header = new TextDecoder().decode(bytes.subarray(headerAt, start));
  const descr = /'descr':\s*'([^']+)'/.exec(header)?.[1];
  const shape = /'shape':\s*\(([^)]*)\)/.exec(header)?.[1]?.split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  if (!descr || !shape || shape.some((n) => !Number.isSafeInteger(n) || n < 0)) throw refuse('has several fields per value or an unreadable header.');
  if (descr.includes('O')) throw refuse('holds Python objects, often sequences of different lengths. Save each sequence as its own .npy file, or pad them to one length.');
  const size = shape.reduce((a, b) => a * b, 1);
  if (/'fortran_order':\s*True/.test(header) && shape.length > 1) throw refuse('is stored column by column. Save it again with np.ascontiguousarray(x).');
  const [, order, code, widthText] = /^([<>|=])([a-zA-Z])(\d+)$/.exec(descr) ?? [];
  const width = Number(widthText);
  const itemBytes = code === 'U' ? width * 4 : width;
  if (!code || start + size * itemBytes > bytes.length) throw code ? new AppError('invalid-input', `The array "${name}" is cut off.`) : refuse(`has the type ${descr}, which is not supported.`);
  const little = order !== '>';

  if (code === 'U' || code === 'S') {
    const texts = Array.from({ length: size }, (_, i) => {
      const at = start + i * itemBytes;
      if (code === 'S') return new TextDecoder('latin1').decode(bytes.subarray(at, at + width)).replace(/\0+$/, '');
      let text = '';
      for (let k = 0; k < width; k++) {
        const point = view.getUint32(at + 4 * k, little);
        if (!point) break;
        text += String.fromCodePoint(point);
      }
      return text;
    });
    return { name, shape, type: 'text', numbers: null, texts };
  }
  const read = (get: (at: number) => number, target: Float32Array | Float64Array) => {
    for (let i = 0; i < size; i++) target[i] = get(start + i * width);
    return target;
  };
  const type = `${{ u: 'uint', i: 'int', f: 'float', b: 'bool' }[code] ?? code}${code === 'b' ? '' : width * 8}`;
  const numbers = (() => {
    switch (type) {
      case 'uint8':
      case 'bool':
        return bytes.subarray(start, start + size);
      case 'int8':
        return new Int8Array(buffer, start, size);
      case 'uint16':
        return read((at) => view.getUint16(at, little), new Float32Array(size));
      case 'int16':
        return read((at) => view.getInt16(at, little), new Float32Array(size));
      case 'float16':
        return read((at) => half(view.getUint16(at, little)), new Float32Array(size));
      case 'float32':
        return read((at) => view.getFloat32(at, little), new Float32Array(size));
      case 'uint32':
        return read((at) => view.getUint32(at, little), new Float64Array(size));
      case 'int32':
        return read((at) => view.getInt32(at, little), new Float64Array(size));
      case 'uint64':
        return read((at) => Number(view.getBigUint64(at, little)), new Float64Array(size));
      case 'int64':
        return read((at) => Number(view.getBigInt64(at, little)), new Float64Array(size));
      case 'float64':
        return read((at) => view.getFloat64(at, little), new Float64Array(size));
      default:
        throw refuse(`has the type ${descr}, which is not supported.`);
    }
  })();
  return { name, shape, type, numbers, texts: null };
}

/** Reads an uncompressed WAV recording. */
export function parseWav(name: string, buffer: ArrayBuffer): { rate: number; channels: Float32Array[] } {
  const view = new DataView(buffer);
  const tag = (at: number) => (at + 4 <= view.byteLength ? String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3)) : '');
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new AppError('invalid-input', `"${name}" is not a WAV recording.`);
  let format = 0;
  let count = 0;
  let rate = 0;
  let bits = 0;
  for (let at = 12; at + 8 <= view.byteLength; ) {
    const size = view.getUint32(at + 4, true);
    if (tag(at) === 'fmt ') {
      format = view.getUint16(at + 8, true);
      count = view.getUint16(at + 10, true);
      rate = view.getUint32(at + 12, true);
      bits = view.getUint16(at + 22, true);
      if (format === 0xfffe && size >= 26) format = view.getUint16(at + 32, true);
    } else if (tag(at) === 'data') {
      const width = bits / 8;
      const valid = (format === 1 && [1, 2, 3, 4].includes(width)) || (format === 3 && (width === 4 || width === 8));
      if (!valid || !count || !rate) break;
      const from = at + 8;
      const length = Math.floor(Math.min(size, view.byteLength - from) / (width * count));
      const get = (p: number) => {
        if (format === 3) return width === 4 ? view.getFloat32(p, true) : view.getFloat64(p, true);
        if (width === 1) return (view.getUint8(p) - 128) / 128;
        if (width === 2) return view.getInt16(p, true) / 32768;
        if (width === 3) return ((view.getInt8(p + 2) << 16) | view.getUint16(p, true)) / 8388608;
        return view.getInt32(p, true) / 2147483648;
      };
      return { rate, channels: Array.from({ length: count }, (_, c) => Float32Array.from({ length }, (_, i) => get(from + (i * count + c) * width))) };
    }
    at += 8 + size + (size % 2);
  }
  throw new AppError('unsupported', `"${name}" is a compressed recording. Save it as an uncompressed (PCM) WAV file.`);
}
