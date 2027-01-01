export const MUTED_PLAYERS_KEY = 'black-umbra-muted-v1';

function storageAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function cleanIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of input.slice(0, 200)) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim().slice(0, 80);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Loads locally muted player ids. Mute is a client-side privacy control. */
export function loadMutedIds(): string[] {
  if (!storageAvailable()) return [];
  try {
    const raw = window.localStorage.getItem(MUTED_PLAYERS_KEY);
    if (!raw) return [];
    return cleanIds(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveMutedIds(ids: string[]): void {
  if (!storageAvailable()) return;
  try {
    window.localStorage.setItem(MUTED_PLAYERS_KEY, JSON.stringify(cleanIds(ids)));
  } catch {
    // Storage can be disabled or full. Mute still works for this session.
  }
}

export function toggleMutedId(ids: string[], id: string): string[] {
  const clean = cleanIds(ids);
  return clean.includes(id) ? clean.filter((entry) => entry !== id) : cleanIds([...clean, id]);
}
