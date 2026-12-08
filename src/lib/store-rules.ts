import { Platform } from 'react-native';

/**
 * App Store rule 3.1.1 / 3.1.3(f): the iPhone app is a free companion to the
 * web service. It may not sell plans, nor point people to buy them outside
 * the app — no "upgrade", "see plans", prices, trial countdowns or links to
 * billing. Android and the website are not affected.
 */
export const NO_SELLING = Platform.OS === 'ios';

/**
 * Server errors that invite the host to buy ("Renew your plan to continue",
 * "part of the Pro plans") said plainly on iPhone instead.
 */
export function storeSafeMessage(message: string, code?: string): string {
  if (!NO_SELLING) return message;
  if (code === 'SUBSCRIPTION_LOCKED') return "This account isn't active.";
  if (code === 'PLAN_FEATURE') return "This feature isn't included in your account.";
  return message;
}
