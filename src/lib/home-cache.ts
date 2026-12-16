import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Home's last loaded data, kept on the phone so opening the app shows it at
 * once while the fresh copy loads, instead of a spinner. One entry per
 * account, only reused on the day it was saved (today's and tomorrow's lists
 * mean nothing the next day), and wiped on sign-out with the session.
 */
const PREFIX = 'home-cache:';

export async function readHomeCache<T>(userId: string, day: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(PREFIX + userId);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { day?: string; data?: T };
    return saved.day === day && saved.data ? saved.data : null;
  } catch {
    return null;
  }
}

export async function writeHomeCache<T>(userId: string, day: string, data: T): Promise<void> {
  try {
    await AsyncStorage.setItem(PREFIX + userId, JSON.stringify({ day, data }));
  } catch {
    // A full disk only costs the instant start.
  }
}

export async function clearHomeCache(): Promise<void> {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(PREFIX));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  } catch {
    // Nothing to do: the next sign-in's account id keys its own entry.
  }
}
