import { analyse } from 'chardet';
import { AppError } from '@/core/errors';

export interface DecodedText {
  text: string;
  encoding: string;
  /** True when the encoding was guessed from byte patterns and could be wrong. */
  uncertain: boolean;
  /** Characters that could not be decoded. */
  replaced: number;
}

export function decodeText(bytes: Uint8Array, requested?: string): DecodedText {
  const encoding = requested ?? byteOrderMark(bytes);
  if (encoding) return decodeAs(bytes, encoding, false);
  try {
    // Strict UTF-8 rejects nearly all text in other encodings, so success is reliable evidence.
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8', uncertain: false, replaced: 0 };
  } catch {
    const guess = analyse(bytes.subarray(0, 200_000)).find((match) => supported(match.name));
    return decodeAs(bytes, guess && !/^utf-8$/i.test(guess.name) ? guess.name.toLowerCase() : 'windows-1252', true);
  }
}

function decodeAs(bytes: Uint8Array, encoding: string, uncertain: boolean): DecodedText {
  if (!supported(encoding)) throw new AppError('unsupported', `The text encoding "${encoding}" is not supported.`);
  const text = new TextDecoder(encoding).decode(bytes);
  return { text, encoding: encoding.toLowerCase(), uncertain, replaced: text.split('\uFFFD').length - 1 };
}

function byteOrderMark(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  return undefined;
}

function supported(encoding: string): boolean {
  try {
    new TextDecoder(encoding);
    return true;
  } catch {
    return false;
  }
}
