import { arPlural } from './dictionary';
import { useLanguage } from './language-context';

/**
 * Check-in links screen (app/host/guests.tsx), EN/FR/AR: the three tabs,
 * "Needs you" versus "Sent", and the sheet for one link. Older wording the
 * screen still uses (welcome message, delete, toasts) stays in dictionary.ts.
 */
const en = {
  title: 'Check-in links',
  tabWaiting: (n: number) => `Waiting ${n}`,
  tabFilled: (n: number) => `Filled ${n}`,
  tabExpired: (n: number) => `Expired ${n}`,
  allPlaces: 'All places',
  choosePlace: 'Show links for',
  newLink: 'New check-in link',

  needsYou: 'Needs you',
  needsYouNone: 'Nothing to send. Every guest has their link.',
  sent: 'Sent',
  sentHint: 'Posted in the guest’s booking chat, or shared by you. Nothing to do.',
  send: 'Send',
  whyRefused: 'The booking site refused the message',
  whyNotSent: 'Not sent yet',
  postedInChat: (day: string) => `In the booking chat since ${day}`,
  reminderPosted: (day: string) => `Reminder posted ${day}`,
  sharedByYou: (day: string) => `You shared it ${day}`,

  comingUp: 'Coming up',
  alreadyStayed: 'Already stayed',
  showMore: (n: number) => `Show ${n} more`,
  idsOf: (got: number, of: number) => `${got} of ${of} IDs`,
  ids: (n: number) => (n === 1 ? '1 ID' : `${n} IDs`),
  contract: 'contract signed',
  welcomeSent: 'welcome sent',
  welcome: 'Welcome',
  searchGuest: 'Search a guest',
  noMatch: 'No guest by that name.',

  expiredHint: 'The stay is over, so these links no longer work.',
  deleteAll: (n: number) => (n === 1 ? 'Delete the expired link' : `Delete all ${n} expired links`),
  deleteAllTitle: (n: number) => (n === 1 ? 'Delete 1 expired link?' : `Delete ${n} expired links?`),
  deleteAllBody: 'They no longer work. Filled-in check-ins are never deleted.',
  deleted: (n: number) => (n === 1 ? '1 link deleted' : `${n} links deleted`),
  deletedSome: (done: number, total: number) => `${done} of ${total} deleted — try again for the others`,
  nothingExpired: 'No expired links.',

  today: 'Today',
  tomorrow: 'Tomorrow',
  whatHappened: 'What happened',
  made: 'Link made',
  stepPosted: 'Posted in the booking chat',
  stepReminder: 'Reminder posted',
  stepShared: 'You shared it',
  refused: 'The booking site refused the message',
  refusedBanner: 'The link didn’t reach the guest’s chat. Send it on WhatsApp or copy it instead.',
  waitingGuest: 'Guest hasn’t filled it in yet',
  filledIn: (ids: string) => `Guest filled it in · ${ids}`,
  sendWhatsApp: 'Send on WhatsApp',
  noPhone: 'This booking came without the guest’s phone number. Copy the link and paste it in your chat with them, or pick them yourself in WhatsApp.',
  call: 'Call guest',
  openProperty: 'Open the property',
  seeDetails: 'See details and IDs',
  close: 'Close',
};

export type LinksStrings = typeof en;

const fr: LinksStrings = {
  title: 'Liens de check-in',
  tabWaiting: (n) => `En attente ${n}`,
  tabFilled: (n) => `Remplis ${n}`,
  tabExpired: (n) => `Expirés ${n}`,
  allPlaces: 'Tous les logements',
  choosePlace: 'Afficher les liens de',
  newLink: 'Nouveau lien de check-in',

  needsYou: 'À faire',
  needsYouNone: 'Rien à envoyer. Chaque voyageur a son lien.',
  sent: 'Envoyés',
  sentHint: 'Publiés dans la conversation de la réservation, ou partagés par vous. Rien à faire.',
  send: 'Envoyer',
  whyRefused: 'Le site de réservation a refusé le message',
  whyNotSent: 'Pas encore envoyé',
  postedInChat: (day) => `Dans la conversation depuis le ${day}`,
  reminderPosted: (day) => `Rappel envoyé le ${day}`,
  sharedByYou: (day) => `Partagé par vous le ${day}`,

  comingUp: 'À venir',
  alreadyStayed: 'Séjours passés',
  showMore: (n) => `Afficher ${n} de plus`,
  idsOf: (got, of) => `${got} pièces d’identité sur ${of}`,
  ids: (n) => (n <= 1 ? `${n} pièce d’identité` : `${n} pièces d’identité`),
  contract: 'contrat signé',
  welcomeSent: 'bienvenue envoyé',
  welcome: 'Bienvenue',
  searchGuest: 'Chercher un voyageur',
  noMatch: 'Aucun voyageur à ce nom.',

  expiredHint: 'Le séjour est passé : ces liens ne fonctionnent plus.',
  deleteAll: (n) => (n === 1 ? 'Supprimer le lien expiré' : `Supprimer les ${n} liens expirés`),
  deleteAllTitle: (n) => (n === 1 ? 'Supprimer 1 lien expiré ?' : `Supprimer ${n} liens expirés ?`),
  deleteAllBody: 'Ils ne fonctionnent plus. Les enregistrements remplis ne sont jamais supprimés.',
  deleted: (n) => (n === 1 ? '1 lien supprimé' : `${n} liens supprimés`),
  deletedSome: (done, total) => `${done} sur ${total} supprimés — réessayez pour les autres`,
  nothingExpired: 'Aucun lien expiré.',

  today: 'Aujourd’hui',
  tomorrow: 'Demain',
  whatHappened: 'Historique',
  made: 'Lien créé',
  stepPosted: 'Publié dans la conversation',
  stepReminder: 'Rappel envoyé',
  stepShared: 'Partagé par vous',
  refused: 'Le site de réservation a refusé le message',
  refusedBanner: 'Le lien n’est pas arrivé dans la conversation. Envoyez-le sur WhatsApp ou copiez-le.',
  waitingGuest: 'Le voyageur ne l’a pas encore rempli',
  filledIn: (ids) => `Rempli par le voyageur · ${ids}`,
  sendWhatsApp: 'Envoyer sur WhatsApp',
  noPhone: 'Cette réservation est arrivée sans le numéro du voyageur. Copiez le lien et collez-le dans votre conversation, ou choisissez le voyageur dans WhatsApp.',
  call: 'Appeler',
  openProperty: 'Ouvrir le logement',
  seeDetails: 'Voir les détails et les pièces',
  close: 'Fermer',
};

const idsAr = (n: number) => arPlural(n, { one: 'هوية واحدة', two: 'هويتان', few: 'هويات', many: 'هوية' });

const ar: LinksStrings = {
  title: 'روابط تسجيل الوصول',
  tabWaiting: (n) => `بانتظار الضيف ${n}`,
  tabFilled: (n) => `مكتملة ${n}`,
  tabExpired: (n) => `منتهية ${n}`,
  allPlaces: 'كل العقارات',
  choosePlace: 'عرض روابط',
  newLink: 'رابط تسجيل جديد',

  needsYou: 'تحتاجك',
  needsYouNone: 'لا شيء للإرسال. كل ضيف لديه رابطه.',
  sent: 'أُرسلت',
  sentHint: 'نُشرت في محادثة الحجز، أو شاركتها بنفسك. لا شيء عليك.',
  send: 'إرسال',
  whyRefused: 'رفض موقع الحجز الرسالة',
  whyNotSent: 'لم يُرسل بعد',
  postedInChat: (day) => `في محادثة الحجز منذ ${day}`,
  reminderPosted: (day) => `أُرسل التذكير ${day}`,
  sharedByYou: (day) => `شاركته ${day}`,

  comingUp: 'القادمة',
  alreadyStayed: 'إقامات سابقة',
  showMore: (n) => `عرض ${n} أخرى`,
  idsOf: (got, of) => `${got} من ${of} هويات`,
  ids: idsAr,
  contract: 'العقد موقّع',
  welcomeSent: 'أُرسل الترحيب',
  welcome: 'ترحيب',
  searchGuest: 'ابحث عن ضيف',
  noMatch: 'لا ضيف بهذا الاسم.',

  expiredHint: 'انتهت الإقامة، فلم تعد هذه الروابط تعمل.',
  deleteAll: (n) => (n === 1 ? 'حذف الرابط المنتهي' : `حذف الروابط المنتهية (${n})`),
  deleteAllTitle: (n) => `حذف ${arPlural(n, { one: 'رابط منتهٍ واحد', two: 'رابطين منتهيين', few: 'روابط منتهية', many: 'رابطًا منتهيًا' })}؟`,
  deleteAllBody: 'لم تعد تعمل. لا تُحذف أبدًا التسجيلات المكتملة.',
  deleted: (n) => `تم حذف ${arPlural(n, { one: 'رابط واحد', two: 'رابطين', few: 'روابط', many: 'رابطًا' })}`,
  deletedSome: (done, total) => `تم حذف ${done} من ${total} — أعد المحاولة للباقي`,
  nothingExpired: 'لا روابط منتهية.',

  today: 'اليوم',
  tomorrow: 'غدًا',
  whatHappened: 'ما حدث',
  made: 'أُنشئ الرابط',
  stepPosted: 'نُشر في محادثة الحجز',
  stepReminder: 'أُرسل التذكير',
  stepShared: 'شاركته بنفسك',
  refused: 'رفض موقع الحجز الرسالة',
  refusedBanner: 'لم يصل الرابط إلى محادثة الحجز. أرسله عبر واتساب أو انسخه.',
  waitingGuest: 'لم يملأه الضيف بعد',
  filledIn: (ids) => `ملأه الضيف · ${ids}`,
  sendWhatsApp: 'إرسال عبر واتساب',
  noPhone: 'وصل هذا الحجز بدون رقم هاتف الضيف. انسخ الرابط والصقه في محادثتك معه، أو اختره بنفسك في واتساب.',
  call: 'اتصال بالضيف',
  openProperty: 'فتح العقار',
  seeDetails: 'عرض التفاصيل والهويات',
  close: 'إغلاق',
};

const all = { EN: en, FR: fr, AR: ar };

export function useLinksStrings(): LinksStrings {
  const { lang } = useLanguage();
  return all[lang as keyof typeof all] ?? en;
}
