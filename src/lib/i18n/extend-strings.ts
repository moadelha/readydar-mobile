import { arPlural } from './dictionary';
import { useLanguage } from './language-context';

/** A guest who stays longer (calendar, Today, the hostel desk). */
const en = {
  extend: 'Stay longer',
  channelNote: (channel: string) => `${channel} keeps its own dates. The extra nights are added as a direct booking, paid to you.`,
  priceNight: 'Price per night (MAD)',
  priceUnit: 'Price per night, per room or bed (MAD)',
  total: (amount: string) => `The guest pays you ${amount}`,
  samePrice: 'Same price per night as the rest of the booking.',
  samePriceExtra: 'Same price per night as the extra nights already added.',
  priceMissing: 'Enter a price per night.',
  upTo: (n: number, day: string) => (n === 1 ? `Only 1 night is free: the place is taken from ${day}.` : `${n} nights are free: the place is taken from ${day}.`),
  taken: (day: string) => `The place is already taken from ${day}, so this stay can’t be extended. Free those nights first.`,
  tellCleaner: (day: string) => `Extended to ${day}. Your cleaner was told the old day: let them know.`,
  staysOn: (day: string) => `Stays on until ${day}, booked directly`,
  extraNights: 'Extra nights, booked directly',
};
type ExtendStrings = typeof en;

const fr: ExtendStrings = {
  extend: 'Prolonger le séjour',
  channelNote: (channel) => `${channel} garde ses dates. Les nuits en plus sont ajoutées en réservation directe, payée à vous.`,
  priceNight: 'Prix par nuit (MAD)',
  priceUnit: 'Prix par nuit, par chambre ou lit (MAD)',
  total: (amount) => `Le voyageur vous paie ${amount}`,
  samePrice: 'Même prix par nuit que le reste de la réservation.',
  samePriceExtra: 'Même prix par nuit que les nuits déjà ajoutées.',
  priceMissing: 'Indiquez un prix par nuit.',
  upTo: (n, day) => (n === 1 ? `Pris à partir du ${day} : une seule nuit est libre.` : `Pris à partir du ${day} : ${n} nuits sont libres.`),
  taken: (day) => `Le logement est déjà pris à partir du ${day} : ce séjour ne peut pas être prolongé. Libérez d’abord ces nuits.`,
  tellCleaner: (day) => `Prolongé : départ ${day} maintenant. Votre agent de ménage a reçu l’ancienne date : prévenez-le.`,
  staysOn: (day) => `Reste jusqu’au ${day}, en réservation directe`,
  extraNights: 'Nuits en plus, en réservation directe',
};

const ar: ExtendStrings = {
  extend: 'تمديد الإقامة',
  channelNote: (channel) => `تبقى تواريخ ${channel} كما هي. تُضاف الليالي الإضافية كحجز مباشر يُدفع لك.`,
  priceNight: 'السعر لليلة (MAD)',
  priceUnit: 'السعر لليلة، لكل غرفة أو سرير (MAD)',
  total: (amount) => `يدفع لك الضيف ${amount}`,
  samePrice: 'نفس سعر الليلة في باقي الحجز.',
  samePriceExtra: 'نفس سعر الليلة في الليالي المضافة من قبل.',
  priceMissing: 'أدخل سعر الليلة.',
  upTo: (n, day) => `${arPlural(n, { one: 'ليلة واحدة متاحة', two: 'ليلتان متاحتان', few: 'ليالٍ متاحة', many: 'ليلة متاحة' })} فقط: المكان محجوز ابتداءً من ${day}.`,
  taken: (day) => `المكان محجوز ابتداءً من ${day}، لذا لا يمكن تمديد هذه الإقامة. أفرغ تلك الليالي أولاً.`,
  tellCleaner: (day) => `تم التمديد إلى ${day}. أُبلغ عامل النظافة بالتاريخ القديم: أخبره بالجديد.`,
  staysOn: (day) => `يبقى حتى ${day}، بحجز مباشر`,
  extraNights: 'ليالٍ إضافية بحجز مباشر',
};

const ALL = { EN: en, FR: fr, AR: ar };

export function useExtendStrings(): ExtendStrings {
  const { lang } = useLanguage();
  return ALL[lang as keyof typeof ALL] ?? en;
}
