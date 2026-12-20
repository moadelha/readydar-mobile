import { Redirect, useLocalSearchParams } from 'expo-router';

/**
 * Making a check-in link is now part of "New booking" (block-dates, offline
 * mode): one form saves the stay with its link and offers to send it. Dates
 * matching an Airbnb/Booking.com stay make that guest's link instead. This
 * address stays for older links and buttons.
 */
export default function NewCheckInRedirect() {
  const { propertyId } = useLocalSearchParams<{ propertyId?: string }>();
  return <Redirect href={{ pathname: '/host/block-dates', params: { mode: 'offline', ...(propertyId ? { propertyId } : {}) } }} />;
}
