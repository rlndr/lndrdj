/**
 * User-imported audio samples. The original file bytes are kept in IndexedDB
 * (so they survive reloads and can be re-decoded at any sample rate) and
 * decoded once into AudioBuffers for playback.
 */

export const SAMPLE_PREFIX = 'sample:';

export const isSampleId = (id: string): boolean => id.startsWith(SAMPLE_PREFIX);

export interface SampleInfo {
  id: string;
  name: string;
  /** Seconds. */
  duration: number;
}

interface SampleRecord {
  id: string;
  name: string;
  data: ArrayBuffer;
}

const DB_NAME = 'lndrdj';
const STORE = 'samples';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function openDb(): Promise<IDBDatabase> {
  const req = indexedDB.open(DB_NAME, 1);
  req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
  return request(req);
}

/** "My Break (final).wav" → "My Break (final)" */
export function sampleName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').trim() || 'Sample';
}

export class SampleLibrary {
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly infos = new Map<string, SampleInfo>();
  private db: Promise<IDBDatabase> | null = null;

  constructor(private readonly ctx: BaseAudioContext) {}

  private store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    this.db ??= openDb();
    return this.db.then((db) => db.transaction(STORE, mode).objectStore(STORE));
  }

  /** Loads and decodes every saved sample. Unreadable ones are skipped. */
  async load(): Promise<void> {
    const records = await request((await this.store('readonly')).getAll() as IDBRequest<SampleRecord[]>);
    await Promise.all(
      records.map(async (r) => {
        try {
          this.add(r.id, r.name, await this.ctx.decodeAudioData(r.data.slice(0)));
        } catch {
          console.warn(`Could not decode saved sample "${r.name}"`);
        }
      }),
    );
  }

  /** Decodes and saves an audio file. Throws if the browser can't decode it. */
  async import(file: File): Promise<SampleInfo> {
    const data = await file.arrayBuffer();
    // decodeAudioData detaches its input, so decode a copy and store the original.
    const buffer = await this.ctx.decodeAudioData(data.slice(0));
    const record: SampleRecord = { id: SAMPLE_PREFIX + crypto.randomUUID(), name: sampleName(file.name), data };
    await request((await this.store('readwrite')).put(record));
    return this.add(record.id, record.name, buffer);
  }

  async remove(id: string): Promise<void> {
    await request((await this.store('readwrite')).delete(id));
    this.buffers.delete(id);
    this.infos.delete(id);
  }

  get(id: string): AudioBuffer | undefined {
    return this.buffers.get(id);
  }

  has(id: string): boolean {
    return this.buffers.has(id);
  }

  list(): SampleInfo[] {
    return [...this.infos.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  private add(id: string, name: string, buffer: AudioBuffer): SampleInfo {
    const info = { id, name, duration: buffer.duration };
    this.buffers.set(id, buffer);
    this.infos.set(id, info);
    return info;
  }
}

/** Plays a sample, transposed by `semitones`. */
export function playSample(ctx: BaseAudioContext, out: AudioNode, buffer: AudioBuffer, semitones: number, t: number, vel: number): void {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = 2 ** (semitones / 12);
  const g = ctx.createGain();
  g.gain.value = vel;
  src.connect(g).connect(out);
  src.start(t);
}
