/** A parsed file before types are decided: every column is text with repeated values stored once. */
export interface RawColumn {
  name: string;
  /** Index into the dictionary, or -1 for an empty cell. */
  codes: Int32Array;
  dictionary: string[];
  /** Set when the file itself says that the values are labels, with their order if it gives one. */
  labelled?: { levels: string[] | null };
}

export interface MalformedRecord {
  /** 1-based data record number, not counting the header. */
  record: number;
  problem: string;
  content: string;
}

export interface RawTable {
  columns: RawColumn[];
  rowCount: number;
  malformedCount: number;
  /** The first malformed records; the count above covers all of them. */
  malformed: MalformedRecord[];
  notices: string[];
  /** Rows above the table that were left out, as they were written. */
  above?: string[];
  /** What the file says about its columns. */
  descriptions?: Record<string, string>;
}

export const malformedLimit = 200;

export class RawBuilder {
  private codes = new Int32Array(1024);
  private readonly lookup = new Map<string, number>();
  private length = 0;

  push(value: string | null | undefined): void {
    if (this.length === this.codes.length) {
      const larger = new Int32Array(this.codes.length * 2);
      larger.set(this.codes);
      this.codes = larger;
    }
    let code = -1;
    if (value !== null && value !== undefined && value !== '') {
      const known = this.lookup.get(value);
      code = known ?? this.lookup.size;
      if (known === undefined) this.lookup.set(value, code);
    }
    this.codes[this.length++] = code;
  }

  /** Adds empty cells until the column has the given length. */
  padTo(length: number): void {
    while (this.length < length) this.push(null);
  }

  build(name: string): RawColumn {
    return { name, codes: this.codes.slice(0, this.length), dictionary: [...this.lookup.keys()] };
  }
}

/** Names blank headers and separates repeated ones, reporting each change. */
export function cleanNames(names: readonly (string | null | undefined)[]): { names: string[]; notices: string[] } {
  const used = new Set<string>();
  const notices: string[] = [];
  let blank = 0;
  let repeated = 0;
  const result = names.map((raw, index) => {
    const base = (raw ?? '').trim() || `Column ${index + 1}`;
    if (!(raw ?? '').trim()) blank++;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base} (${n})`;
    if (name !== base) repeated++;
    used.add(name);
    return name;
  });
  if (blank) notices.push(`${blank} ${blank === 1 ? 'column had' : 'columns had'} no name and got a numbered one.`);
  if (repeated) notices.push(`${repeated} repeated column ${repeated === 1 ? 'name was' : 'names were'} numbered.`);
  return { names: result, notices };
}
