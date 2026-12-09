import { type SampleInfo, isProjectSample } from './audio/samples';
import { SOUNDS, type SoundDef } from './audio/sounds';

/** One entry in the sound browser: a built-in synth or an imported sample. */
export interface LibraryItem {
  id: string;
  name: string;
  category: string;
  tags: string;
  /** Imported samples only. */
  duration?: number;
  /** Samples from the project's samples/ folder: their subfolder ("" at the top level). */
  folder?: string;
}

export function libraryItems(samples: SampleInfo[]): LibraryItem[] {
  const synths = Object.entries(SOUNDS).map(([id, d]: [string, SoundDef]) => ({
    id,
    name: d.name,
    category: d.category,
    tags: d.tags,
  }));
  const imported = samples.map((s) => ({
    id: s.id,
    name: s.name,
    category: 'Samples',
    // Subfolder names are searchable: samples/breaks/x.wav matches "breaks".
    tags: `sample imported user ${s.folder?.replaceAll('/', ' ') ?? ''}`.trim(),
    duration: s.duration,
    folder: isProjectSample(s.id) ? (s.folder ?? '') : undefined,
  }));
  return [...imported, ...synths];
}

/** True if the letters of `needle` appear in order in `hay` ("lsr" matches "laser"). */
function subsequence(needle: string, hay: string): boolean {
  let i = 0;
  for (const ch of hay) if (ch === needle[i] && ++i === needle.length) return true;
  return needle.length === 0;
}

function scoreToken(token: string, item: LibraryItem): number {
  const name = item.name.toLowerCase();
  if (name.startsWith(token)) return 4;
  if (name.split(/[\s-]+/).some((w) => w.startsWith(token))) return 3;
  if (name.includes(token)) return 2;
  if (`${item.category} ${item.tags}`.toLowerCase().includes(token)) return 1.5;
  if (subsequence(token, name)) return 0.5;
  return 0;
}

/**
 * Filters and ranks library items. Every word of the query must match the
 * name, category or tags (or loosely match the name); better matches first.
 */
export function search(items: LibraryItem[], query: string): LibraryItem[] {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return items;
  const scored: Array<[LibraryItem, number]> = [];
  for (const item of items) {
    let total = 0;
    for (const token of tokens) {
      const s = scoreToken(token, item);
      if (s === 0) {
        total = 0;
        break;
      }
      total += s;
    }
    if (total > 0) scored.push([item, total]);
  }
  // Stable sort keeps library order among equal scores.
  return scored.sort((a, b) => b[1] - a[1]).map(([item]) => item);
}
