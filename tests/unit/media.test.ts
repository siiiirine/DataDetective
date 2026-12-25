import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import planted from '../fixtures/planted.json';
import { zipEntries } from '@/media/archive';
import { gather, pairArrays, placeFiles, readingsOf, signalFromText, fromTable } from '@/media/gather';
import { findCopies, findings, judge } from '@/media/judge';
import { mainPeriod, measureImage, measureSignal, measureText, signalMeasures } from '@/media/measure';
import { tsne } from '@/media/neighbours';
import { parseNpy, parseWav } from '@/media/npy';
import { readPack, writePack } from '@/media/pack';
import type { Measured } from '@/media/types';
import { categoryColumn, createDataset, numberColumn } from '@/data/column';
import { seededRandom } from '@/core/random';

const sample = async (name: string) => new Blob([await readFile(`public/gallery/media/${name}`)]);
const quiet = () => Promise.resolve();

function npy(descr: string, shape: number[], body: Uint8Array): ArrayBuffer {
  const head = `{'descr': '${descr}', 'fortran_order': False, 'shape': (${shape.join(', ')}${shape.length === 1 ? ',' : ''}), }`.padEnd(117) + '\n';
  return Uint8Array.from([0x93, ...Buffer.from('NUMPY'), 1, 0, head.length & 255, head.length >> 8, ...Buffer.from(head), ...body]).buffer;
}

describe('files', () => {
  it('reads NumPy arrays of several types', () => {
    expect([...parseNpy('a', npy('<f4', [2, 2], new Uint8Array(new Float32Array([1, -2.5, 3, NaN]).buffer))).numbers! as Float32Array]).toEqual([1, -2.5, 3, NaN]);
    expect([...(parseNpy('a', npy('<i8', [2], new Uint8Array(new BigInt64Array([-5n, 7n]).buffer))).numbers as Float64Array)]).toEqual([-5, 7]);
    // 1.5 and -2 as 16-bit numbers.
    expect([...(parseNpy('a', npy('<f2', [2], new Uint8Array(new Uint16Array([0x3e00, 0xc000]).buffer))).numbers as Float32Array)]).toEqual([1.5, -2]);
    expect(parseNpy('a', npy('<U3', [2], new Uint8Array(new Uint32Array([97, 98, 0, 233, 0, 0]).buffer))).texts).toEqual(['ab', 'é']);
  });

  it('refuses arrays it cannot read, saying why', () => {
    expect(() => parseNpy('x', npy('|O', [2], new Uint8Array(16)))).toThrow(/Python objects/);
    expect(() => parseNpy('x', npy('<f8', [9], new Uint8Array(16)))).toThrow(/cut off/);
    expect(() => parseNpy('x', new Uint8Array(40).buffer)).toThrow(/not a NumPy file/);
  });

  it('reads WAV recordings with several channels', () => {
    const data = new Int16Array([16384, -16384, 0, 32767]);
    const b = new DataView(new ArrayBuffer(52));
    [...'RIFF'].forEach((c, i) => b.setUint8(i, c.charCodeAt(0)));
    [...'WAVEfmt '].forEach((c, i) => b.setUint8(8 + i, c.charCodeAt(0)));
    b.setUint32(16, 16, true);
    b.setUint16(20, 1, true);
    b.setUint16(22, 2, true);
    b.setUint32(24, 8000, true);
    b.setUint16(34, 16, true);
    [...'data'].forEach((c, i) => b.setUint8(36 + i, c.charCodeAt(0)));
    b.setUint32(40, 8, true);
    data.forEach((v, i) => b.setInt16(44 + 2 * i, v, true));
    const wav = parseWav('a.wav', b.buffer);
    expect(wav.rate).toBe(8000);
    expect(wav.channels.map((c) => [...c].map((v) => Math.round(v * 100) / 100))).toEqual([[0.5, 0], [-0.5, 1]]);
  });

  it('opens archives and refuses damaged ones', async () => {
    const entries = await zipEntries(await sample('signs.zip'));
    expect(entries).toHaveLength(planted.signs.items + 1);
    const image = await entries.find((e) => e.path.endsWith('stop-000.jpg'))!.read();
    expect([...new Uint8Array(await image.arrayBuffer()).subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    await expect(zipEntries(new Blob(['not a zip']))).rejects.toThrow(/damaged/);
  });
});

describe('understanding what was chosen', () => {
  it('takes splits and labels from folders, or labels from names', () => {
    expect(placeFiles(['set/train/cat/1.png', 'set/train/dog/2.png', 'set/valid/cat/3.png']).places).toEqual([
      { split: 'train', label: 'cat' },
      { split: 'train', label: 'dog' },
      { split: 'validation', label: 'cat' },
    ]);
    const named = placeFiles(Array.from({ length: 20 }, (_, i) => `all/${i % 2 ? 'cat' : 'dog'}.${i}.jpg`));
    expect(named.from).toBe('names');
    expect(named.places[1]!.label).toBe('cat');
    // One folder for everything says nothing about the content.
    expect(placeFiles(['photos/a.png', 'photos/b.png']).from).toBeNull();
  });

  it('uses a table of labels beside the files', async () => {
    const files = ['a.png', 'b.png', 'c.png'].map((path) => ({ path: `x/${path}`, blob: new Blob(['']) }));
    const { items, plan } = await gather([...files, { path: 'x/labels.csv', blob: new Blob(['id,label\na,cat\nb,dog\nc,cat\n']) }]);
    expect(items('', 0).map((i) => i.label)).toEqual(['cat', 'dog', 'cat']);
    expect(plan.notes[0]).toMatch(/column "label" of labels.csv/);
  });

  it('pairs arrays with their labels in each split', () => {
    const a = (name: string, shape: number[]) => ({ name, shape, type: 'uint8', numbers: new Uint8Array(shape.reduce((x, y) => x * y)), texts: null });
    const pairs = pairArrays([a('x_train.npy', [4, 8, 8]), a('y_train.npy', [4]), a('X_test.npy', [4, 8, 8]), a('y_test.npy', [4, 1])]);
    expect(pairs.map((p) => [p.split, p.labels?.length])).toEqual([['train', 4], ['test', 4]]);
  });

  it('offers other readings when a shape is ambiguous', () => {
    const first = (shape: number[], type = 'float32') => readingsOf({ shape, type })[0]!.id;
    expect(first([100, 28, 28], 'uint8')).toBe('grey');
    expect(first([100, 128, 3])).toBe('steps-first');
    expect(first([100, 3, 128])).toBe('channels-first');
    expect(first([100, 32, 32, 3])).toBe('pixels-last');
    expect(first([100, 3, 32, 32])).toBe('pixels-first');
    expect(first([100, 200])).toBe('flat');
    expect(first([100_000, 6])).toBe('windows');
    expect(readingsOf({ shape: [100, 3, 128], type: 'float32' })).toHaveLength(2);
  });

  it('reads signals from text, leaving out the clock', () => {
    const [x, y, ...rest] = signalFromText('a', 'time,x,y\n0,1,2\n1,,4\n');
    expect([rest.length, [...x!], [...y!]]).toEqual([0, [1, NaN], [2, 4]]);
    expect([...signalFromText('b', '1 2 3')[0]!]).toEqual([1, 2, 3]);
    expect(() => signalFromText('c', 'a\nb\n')).toThrow(/no numbers/);
  });

  it('turns table rows into signals', async () => {
    const data = createDataset([categoryColumn('id', ['a', 'b', 'a', 'b']), numberColumn('t', [2, 1, 1, 2]), numberColumn('v', [20, 1, 10, null]), categoryColumn('k', ['p', 'q', 'p', 'z'])]);
    const items = fromTable(data, { type: 'sequences', id: 'id', order: 't', values: ['v'], label: 'k' }).items('', 0);
    const load = async (i: number) => (await items[i]!.load()) as { channels: Float32Array[] };
    expect(items.map((i) => [i.name, i.label])).toEqual([['b', ''], ['a', 'p']]);
    expect([...(await load(1)).channels[0]!]).toEqual([10, 20]);
    expect([...(await load(0)).channels[0]!]).toEqual([1, NaN]);
  });
});

describe('measuring', () => {
  it('measures images whose answers are known', () => {
    const board = new Uint8ClampedArray(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : (Math.floor(i / 4) + Math.floor(i / 64)) % 2 ? 255 : 0));
    const m = measureImage(board, 16, 16);
    expect(m.values[0]).toBeCloseTo(0.5, 5);
    expect(m.values[1]).toBeCloseTo(0.5, 5);
    expect(m.values[3]).toBeGreaterThan(1e5);
    expect(m.grey).toBe(true);
    const red = measureImage(new Uint8ClampedArray(64).map((_, i) => (i % 4 === 0 || i % 4 === 3 ? 255 : 0)), 4, 4);
    expect([red.grey, red.values[2]]).toEqual([false, 1]);
    expect(red.sums.slice(0, 6)).toEqual([16, 16, 16, 16, 0, 0]);
  });

  it('measures signals, keeping gaps apart from zeros', () => {
    const wave = Float32Array.from({ length: 400 }, (_, i) => Math.sin((2 * Math.PI * i) / 25));
    expect(mainPeriod(wave)).toBe(25);
    const random = seededRandom(1);
    expect(mainPeriod(Float32Array.from({ length: 400 }, () => random()))).toBeNull();
    const m = measureSignal([Float32Array.from([1, 1, NaN, 3, 0, 0])], null);
    const get = (name: (typeof signalMeasures)[number]) => m.values[signalMeasures.indexOf(name)];
    expect([get('average'), get('missing share'), get('padding')]).toEqual([1, expect.closeTo(1 / 6), 2]);
    expect(m.sums).toEqual([5, 5, 11]);
    expect(measureSignal([new Float32Array([NaN, NaN])], null).values[0]).toBeNull();
  });

  it('measures texts', () => {
    const { values } = measureText('Hello world. Hello again!');
    expect(values.slice(0, 4)).toEqual([25, 4, 2, 0.75]);
    expect(measureText('').values[3]).toBeNull();
  });
});

const signalItems = async (name: string) => {
  const { items, plan } = await gather([{ path: name, blob: await sample(name) }]);
  const measured: Measured[] = [];
  for (const item of items(plan.readings[0]!.id, 0)) {
    const content = await item.load();
    if (content.type !== 'signal') throw new Error('not a signal');
    const m = measureSignal(content.channels, null);
    const hash = Buffer.concat(content.channels.map((c) => Buffer.from(c.buffer))).toString('base64');
    measured.push({ ...item, ...m, shape: [content.channels[0]!.length, content.channels.length], texts: [], preview: new Uint8Array(1), tiny: null, hash });
  }
  return { measured, plan };
};

describe('judging a dataset', () => {
  it('finds the faults planted in the gestures and little else', async () => {
    const { measured, plan } = await signalItems('gestures.npz');
    expect(plan).toMatchObject({ kind: 'signals', count: planted.gestures.items });
    const health = await judge('signals', measured, [...signalMeasures], quiet);
    expect(health.copies.map((c) => c.items)).toEqual(planted.gestures.copies);
    expect(health.leaks).toEqual([0, 1, 2]);
    expect(health.doubts.map((d) => d.item).sort((a, b) => a - b)).toEqual(Object.keys(planted.gestures.wrong).map(Number));
    for (const d of health.doubts) expect(d.suggested).toBe(planted.gestures.wrong[String(d.item) as keyof typeof planted.gestures.wrong]);
    expect(health.unusual.map((u) => u.item)).toEqual(expect.arrayContaining([...planted.gestures.missing, ...planted.gestures.constant]));
    expect(health.unusual.length).toBeLessThan(12);
    expect(health.separation!.accuracy).toBeGreaterThan(0.95);
    expect(health.separation!.acrossSplits).toBe(true);
    const header = { kind: 'signals' as const, items: measured.map((m) => ({ ...m, at: 0, size: 0 })), health: { ...health, unreadable: [], notices: [] } };
    expect(findings(header).map((f) => f.level)[0]).toBe('high');
    expect(findings(header).map((f) => f.title)).toContain('Some labels look doubtful');
  });

  it('doubts no label when labels mean nothing', async () => {
    const random = seededRandom(4);
    const items = Array.from({ length: 200 }, (_, i): Measured => ({ name: String(i), label: random() < 0.5 ? 'a' : 'b', split: '', shape: [10, 1], values: signalMeasures.map(() => 1), texts: [], preview: new Uint8Array(), descriptor: Float32Array.from({ length: 8 }, () => random()), hash: String(i), tiny: null, sums: [] }));
    const health = await judge('signals', items, [...signalMeasures], quiet);
    expect(health.doubts).toEqual([]);
    expect(health.separation!.accuracy).toBeLessThan(0.65);
  });

  it('finds near copies but not merely similar images', () => {
    const random = seededRandom(2);
    const base = Uint8Array.from({ length: 256 }, () => 60 + random() * 120);
    const near = base.map((v) => v + 2);
    const other = base.map((v, i) => (i < 128 ? v + 25 : v - 25));
    const copies = findCopies([base, near, other].map((tiny, i) => ({ tiny, hash: String(i) })));
    expect(copies).toEqual([{ items: [0, 1], exact: false }]);
    // Blank images are not copies of one another.
    expect(findCopies([1, 2].map((v) => ({ tiny: new Uint8Array(256).fill(100 + v), hash: String(v) })))).toEqual([]);
  });

  it('keeps groups together on the map, the same way every time', async () => {
    const random = seededRandom(9);
    const points = Array.from({ length: 150 }, (_, i) => Float32Array.from({ length: 10 }, (_, c) => (c === i % 3 ? 5 : 0) + random()));
    const map = await tsne(points, quiet, { perplexity: 15 });
    expect(await tsne(points, quiet, { perplexity: 15 })).toEqual(map);
    const same = map.filter(([x, y], i) => {
      const [nearest] = map.map(([a, b], j) => [j === i ? Infinity : (a - x) ** 2 + (b - y) ** 2, j] as const).sort((p, q) => p[0] - q[0]);
      return nearest![1] % 3 === i % 3;
    });
    expect(same.length).toBe(150);
  });
});

describe('packs', () => {
  const health = { labels: [], splits: [], copies: [], leaks: [], conflicts: [], doubts: [], separation: null, unusual: [], unreadable: [], notices: [], map: [] };
  const item = { name: 'a', label: '', split: '', values: [1, null], at: 0, size: 3, shape: [1, 1] as [number, number] };
  const header = { version: 1 as const, kind: 'texts' as const, measures: ['x', 'y'], channels: [], rate: null, items: [item], sums: [[]], health };
  it('returns what was written', async () => {
    const pack = await readPack(writePack(header, [new Uint8Array([7, 8, 9])]));
    expect(pack.header).toEqual(header);
    expect([...new Uint8Array(await pack.preview(0).arrayBuffer())]).toEqual([7, 8, 9]);
  });
  it('refuses damaged ones', async () => {
    await expect(readPack(new Blob(['nonsense and more']))).rejects.toThrow(/damaged/);
    await expect(readPack(writePack(header, []))).rejects.toThrow(/damaged/);
    await expect(readPack(writePack({ ...header, health: { ...health, unusual: [{ item: 5, reason: '' }] } }, [new Uint8Array(3)]))).rejects.toThrow(/damaged/);
  });
});
