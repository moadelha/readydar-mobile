import { useLanguage } from './language-context';

/**
 * "New booking": one flow for a guest who booked directly. It saves the
 * stay and its check-in link together, then offers to send the link.
 */
const en = {
  title: 'New booking',
  sheetDesc: 'A guest who booked with you directly. You get their check-in link.',
  guestName: 'Guest name',
  guestNamePlaceholder: 'e.g. Karim Benali',
  nameRequired: 'Add the guest’s name.',
  guests: 'Guests',
  pricePerNight: 'Price per night (MAD)',
  priceHint: 'Leave empty to use the place’s usual price.',
  priceInvalid: 'Enter a price of 0 or more.',
  formLanguage: 'Language of the guest’s check-in form',
  channelGuestTitle: (name: string, channel: string) => `${name} already booked these dates on ${channel}`,
  channelGuestBody: 'No new booking is made: you get the check-in link for this guest.',
  makeLink: 'Make the check-in link',
  save: 'Save the booking',
  savedTitle: 'Booking saved',
  linkMadeTitle: 'Check-in link ready',
  savedBody: 'Send the guest their check-in link: they fill in their details and IDs before arriving.',
  sendWhatsApp: 'Send on WhatsApp',
  shareOther: 'Share another way',
  copy: 'Copy link',
  copied: 'Copied',
  done: 'Done',
  someone: 'This guest',
};

export type BookingStrings = typeof en;

const fr: BookingStrings = {
  title: 'Nouvelle réservation',
  sheetDesc: 'Un voyageur qui a réservé directement avec vous. Vous obtenez son lien de check-in.',
  guestName: 'Nom du voyageur',
  guestNamePlaceholder: 'ex. Karim Benali',
  nameRequired: 'Ajoutez le nom du voyageur.',
  guests: 'Voyageurs',
  pricePerNight: 'Prix par nuit (MAD)',
  priceHint: 'Laissez vide pour le prix habituel du logement.',
  priceInvalid: 'Entrez un prix de 0 ou plus.',
  formLanguage: 'Langue du formulaire de check-in',
  channelGuestTitle: (name, channel) => `${name} a déjà réservé ces dates sur ${channel}`,
  channelGuestBody: 'Aucune nouvelle réservation : vous obtenez le lien de check-in de ce voyageur.',
  makeLink: 'Créer le lien de check-in',
  save: 'Enregistrer la réservation',
  savedTitle: 'Réservation enregistrée',
  linkMadeTitle: 'Lien de check-in prêt',
  savedBody: 'Envoyez au voyageur son lien de check-in : il remplit ses informations et ses pièces d’identité avant d’arriver.',
  sendWhatsApp: 'Envoyer sur WhatsApp',
  shareOther: 'Partager autrement',
  copy: 'Copier le lien',
  copied: 'Copié',
  done: 'Terminé',
  someone: 'Ce voyageur',
};

const ar: BookingStrings = {
  title: 'حجز جديد',
  sheetDesc: 'ضيف حجز معك مباشرة. تحصل على رابط تسجيل وصوله.',
  guestName: 'اسم الضيف',
  guestNamePlaceholder: 'مثلًا: كريم بنعلي',
  nameRequired: 'أضف اسم الضيف.',
  guests: 'عدد الضيوف',
  pricePerNight: 'السعر لليلة (درهم)',
  priceHint: 'اتركه فارغًا لاستعمال السعر المعتاد للعقار.',
  priceInvalid: 'أدخل سعرًا يساوي 0 أو أكثر.',
  formLanguage: 'لغة استمارة تسجيل الوصول',
  channelGuestTitle: (name, channel) => `${name} حجز هذه التواريخ مسبقًا على ${channel}`,
  channelGuestBody: 'لن يُنشأ حجز جديد: ستحصل على رابط تسجيل الوصول لهذا الضيف.',
  makeLink: 'إنشاء رابط تسجيل الوصول',
  save: 'حفظ الحجز',
  savedTitle: 'تم حفظ الحجز',
  linkMadeTitle: 'رابط تسجيل الوصول جاهز',
  savedBody: 'أرسل للضيف رابط تسجيل الوصول: يملأ معلوماته ووثائق هويته قبل الوصول.',
  sendWhatsApp: 'إرسال عبر واتساب',
  shareOther: 'مشاركة بطريقة أخرى',
  copy: 'نسخ الرابط',
  copied: 'تم النسخ',
  done: 'تم',
  someone: 'هذا الضيف',
};

const all = { EN: en, FR: fr, AR: ar };

export function useBookingStrings(): BookingStrings {
  const { lang } = useLanguage();
  return all[lang as keyof typeof all] ?? en;
}
