import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Which console the account had last time (rentals or hostel, Pro or not), so
 * the app opens on the right tabs at once, and still does without a
 * connection. The server's answer replaces it; wiped on sign-out.
 */
const PREFIX = 'plan-cache:';

export interface SavedPlan {
  isPro: boolean;
  businessType: 'RENTALS' | 'HOSTEL';
}

export async function readPlanCache(userId: string): Promise<SavedPlan | null> {
  try {
    const raw = await AsyncStorage.getItem(PREFIX + userId);
    const saved = raw ? (JSON.parse(raw) as Partial<SavedPlan>) : null;
    return saved ? { isPro: saved.isPro === true, businessType: saved.businessType === 'HOSTEL' ? 'HOSTEL' : 'RENTALS' } : null;
  } catch {
    return null;
  }
}

export async function writePlanCache(userId: string, plan: SavedPlan): Promise<void> {
  try {
    await AsyncStorage.setItem(PREFIX + userId, JSON.stringify(plan));
  } catch {
    // Only costs the next offline start.
  }
}

export async function clearPlanCache(): Promise<void> {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(PREFIX));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  } catch {
    // Keyed by account: the next sign-in reads its own.
  }
}
