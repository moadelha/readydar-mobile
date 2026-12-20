import { useLanguage } from './language-context';

/**
 * Navigation words: the Today tab, the + sheet's expense row, and More's
 * "Your places". Kept apart from dictionary.ts so this change stands alone.
 */
const en = {
  tabToday: 'Today',
  expenseDesc: 'A bill, a repair, the cleaner’s pay',
  yourPlaces: 'Your places',
  placeDesc: 'Door, wifi, rules, photos',
  allPlaces: (n: number) => (n > 3 ? `All ${n} places` : 'All places and add one'),
  checkinsToday: 'Arriving today',
  checkinsTomorrow: 'Arriving tomorrow',
  noCheckinsToday: 'Nobody arrives today',
  noCheckinsTomorrow: 'Nobody arrives tomorrow',
  laterArrivals: (n: number) => (n === 1 ? '1 more arriving later' : `${n} more arriving later`),
  linksTitle: 'Check-in links',
  noLink: 'No check-in link',
  linksFilled: 'Filled',
  linksSent: 'Sent, not filled',
  linksNotSent: 'Not sent',
  apartmentsToday: 'Your apartments today',
  leavingToday: 'Leaving today',
  leavingTomorrow: 'Leaving tomorrow',
  arrivesAt: (name: string, time: string | null) => (time ? `${name} arrives ${time}` : `${name} arrives today`),
  leavesToday: 'leaves today',
  aGuest: 'A guest',
  leavesTomorrow: 'leaves tomorrow',
};

export type NavStrings = typeof en;

const fr: NavStrings = {
  tabToday: 'Aujourd’hui',
  expenseDesc: 'Une facture, une réparation, la paie du ménage',
  yourPlaces: 'Vos logements',
  placeDesc: 'Porte, wifi, règles, photos',
  allPlaces: (n) => (n > 3 ? `Les ${n} logements` : 'Tous les logements, en ajouter un'),
  checkinsToday: 'Arrivées aujourd’hui',
  checkinsTomorrow: 'Arrivées demain',
  noCheckinsToday: 'Personne n’arrive aujourd’hui',
  noCheckinsTomorrow: 'Personne n’arrive demain',
  laterArrivals: (n) => (n === 1 ? '1 autre arrivée plus tard' : `${n} autres arrivées plus tard`),
  linksTitle: 'Liens de check-in',
  noLink: 'Pas de lien de check-in',
  linksFilled: 'Remplis',
  linksSent: 'Envoyés, pas remplis',
  linksNotSent: 'Pas envoyés',
  apartmentsToday: 'Vos logements aujourd’hui',
  leavingToday: 'Départs aujourd’hui',
  leavingTomorrow: 'Départs demain',
  arrivesAt: (name, time) => (time ? `${name} arrive à ${time}` : `${name} arrive aujourd’hui`),
  leavesToday: 'part aujourd’hui',
  aGuest: 'Un voyageur',
  leavesTomorrow: 'part demain',
};

const ar: NavStrings = {
  tabToday: 'اليوم',
  expenseDesc: 'فاتورة، إصلاح، أجرة التنظيف',
  yourPlaces: 'عقاراتك',
  placeDesc: 'الباب، الواي فاي، القواعد، الصور',
  allPlaces: (n) => (n > 3 ? `كل العقارات (${n})` : 'كل العقارات وإضافة عقار'),
  checkinsToday: 'الوصول اليوم',
  checkinsTomorrow: 'الوصول غدًا',
  noCheckinsToday: 'لا أحد يصل اليوم',
  noCheckinsTomorrow: 'لا أحد يصل غدًا',
  laterArrivals: (n) => (n === 1 ? 'وصول آخر لاحقًا' : `${n} حالات وصول لاحقًا`),
  linksTitle: 'روابط تسجيل الوصول',
  noLink: 'بدون رابط تسجيل الوصول',
  linksFilled: 'مكتملة',
  linksSent: 'أُرسلت ولم تُملأ',
  linksNotSent: 'لم تُرسل',
  apartmentsToday: 'عقاراتك اليوم',
  leavingToday: 'المغادرة اليوم',
  leavingTomorrow: 'المغادرة غدًا',
  arrivesAt: (name, time) => (time ? `يصل ${name} على ${time}` : `يصل ${name} اليوم`),
  leavesToday: 'يغادر اليوم',
  aGuest: 'ضيف',
  leavesTomorrow: 'يغادر غدًا',
};

const all = { EN: en, FR: fr, AR: ar };

export function useNavStrings(): NavStrings {
  const { lang } = useLanguage();
  return all[lang as keyof typeof all] ?? en;
}
