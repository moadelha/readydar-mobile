import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The establishment an owner with several hostels is working on. Picking one
 * on any screen (bed plan, cash, meals and activities, new stay, front desk)
 * makes every other screen open on it too, and the app remembers it the next
 * time it opens. Without a choice yet, screens open on the first one by name,
 * so they all agree.
 */
const KEY = 'readydar_chosen_property';

let chosen: string | null = null;

const ready: Promise<void> = AsyncStorage.getItem(KEY)
  .then((v) => {
    if (v && !chosen) chosen = v;
  })
  .catch(() => {});

/** The same order everywhere: by name. */
export function byName<T>(list: T[], nameOf: (x: T) => string): T[] {
  return [...list].sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
}

/** Remembers the owner's choice (only an explicit pick, never a default). */
export function setChosenProperty(id: string) {
  chosen = id;
  AsyncStorage.setItem(KEY, id).catch(() => {});
}

/**
 * Which establishment a screen shows: the one last picked anywhere in the
 * app, else what this screen already shows, else the first by name. Ids not
 * in the list (an archived place, another account's) are skipped.
 */
export async function pickProperty<T>(
  list: T[],
  idOf: (x: T) => string,
  nameOf: (x: T) => string,
  current?: string | null,
): Promise<string | null> {
  await ready;
  const ids = new Set(list.map(idOf));
  if (chosen && ids.has(chosen)) return chosen;
  if (current && ids.has(current)) return current;
  const first = byName(list, nameOf)[0];
  return first ? idOf(first) : null;
}
