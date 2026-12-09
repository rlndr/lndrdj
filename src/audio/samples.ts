/**
 * User-imported audio samples. The original file bytes are kept in IndexedDB
 * (so they survive reloads and can be re-decoded at any sample rate) and
 * decoded once into AudioBuffers for playback.
 */

export const SAMPLE_PREFIX = 'sample:';
/** Samples from the project's samples/ folder are identified by their path, so saves keep working. */
const PROJECT_PREFIX = 'sample:file:';

export const isSampleId = (id: string): boolean => id.startsWith(SAMPLE_PREFIX);
export const isProjectSample = (id: string): boolean => id.startsWith(PROJECT_PREFIX);

export interface SampleInfo {
  id: string;
  name: string;
  /** Seconds. */
  duration: number;
  /** samples/ subfolder ("breaks/jungle"), for project samples. */
  folder?: string;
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

  /**
   * Loads audio files from the project's samples/ folder.
   * `files` maps a path like "/samples/breaks/amen.wav" to a fetchable URL.
   * Returns the names of files that couldn't be decoded.
   */
  async loadProject(files: Record<string, string>): Promise<string[]> {
    const failed: string[] = [];
    await Promise.all(
      Object.entries(files).map(async ([path, url]) => {
        const rel = path.replace(/^\/?samples\//, '');
        const parts = rel.split('/');
        const file = parts.pop()!;
        try {
          const data = await (await fetch(url)).arrayBuffer();
          const buffer = await this.ctx.decodeAudioData(data);
          this.add(PROJECT_PREFIX + rel, sampleName(file), buffer, parts.join('/') || undefined);
        } catch {
          failed.push(rel);
        }
      }),
    );
    return failed;
  }

  async remove(id: string): Promise<void> {
    if (isProjectSample(id)) throw new Error('Project samples are removed by deleting the file from samples/');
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

  private add(id: string, name: string, buffer: AudioBuffer, folder?: string): SampleInfo {
    const info: SampleInfo = { id, name, duration: buffer.duration, folder };
    this.buffers.set(id, buffer);
    this.infos.set(id, info);
    return info;
  }
}

export interface SliceSpec {
  /** Which slice to play. */
  index: number;
  /** How many equal slices the sample is cut into. */
  count: number;
  /** Playback rate: fits the sample to the tempo, times any transpose. */
  rate: number;
}

/**
 * Plays one slice of a sample with tiny fades at both ends (slices start and end
 * mid-waveform, which would otherwise click). Returns a handle so the next slice
 * on the same track can cut this one off.
 */
export function playSlice(
  ctx: BaseAudioContext,
  out: AudioNode,
  buffer: AudioBuffer,
  slice: SliceSpec,
  t: number,
  vel: number,
): { choke(time: number): void } {
  const sliceLen = buffer.duration / slice.count;
  const heard = sliceLen / slice.rate; // seconds of real time the slice lasts
  const fade = Math.min(0.004, heard / 4);

  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = slice.rate;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(vel, t + fade);
  env.gain.setValueAtTime(vel, t + heard - fade);
  env.gain.linearRampToValueAtTime(0, t + heard);
  const choke = ctx.createGain();
  src.connect(env).connect(choke).connect(out);
  src.start(t, slice.index * sliceLen);
  src.stop(t + heard + 0.01);
  return {
    choke(time) {
      if (time >= t + heard) return;
      choke.gain.setValueAtTime(1, time);
      choke.gain.linearRampToValueAtTime(0, time + 0.004);
    },
  };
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
