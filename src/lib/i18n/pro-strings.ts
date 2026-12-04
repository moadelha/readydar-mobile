import { useLanguage } from './language-context';
import { arPlural } from './dictionary';

/**
 * Copy (EN/FR/AR) for automatic pricing on the phone and the quick expense
 * form. Kept apart from dictionary.ts, which other work also edits.
 */
const en = {
  auto: {
    button: 'Automatic prices',
    on: 'On',
    off: 'Off',
    title: 'Automatic prices',
    intro: 'Every morning ReadyDar moves your prices with demand: up when nights fill fast or an event is on, down when it’s quiet. Never below your lowest price.',
    enable: 'Set prices automatically',
    whole: 'Whole place',
    lowest: (cur: string) => `Lowest (${cur})`,
    highest: (cur: string) => `Highest (${cur}, optional)`,
    yourPrice: (price: string) => `Your price: ${price}`,
    minStays: 'Fix minimum stays too',
    minStaysHint: 'Shortens the minimum stay for gap nights and last-minute dates.',
    save: 'Save',
    saved: 'Saved. Prices are updated.',
    turnedOff: (n: number) => (n === 1 ? 'Off. 1 night is back to your price.' : `Off. ${n} nights are back to your price.`),
    needLowest: 'Set a lowest price for every room type first.',
    lastRun: (when: string) => `Last update ${when}`,
    changed: 'What it changed',
    nothingChanged: 'No price changed yet.',
    range: (from: string, to: string, nights: number) => (nights === 1 ? from : `${from} → ${to}`),
    proOnly: 'Automatic prices come with Pro and Hostel plans.',
    managersOnly: 'Only the owner and managers change automatic prices.',
    error: 'Could not load automatic prices.',
    saveError: 'Could not save automatic prices.',
    reasons: {
      SOLD: 'Few left',
      AHEAD: 'Booking faster than usual',
      BEHIND: 'Booking slower than usual',
      LAST_YEAR_FULL: 'Full last year',
      EVENT: 'Event nearby',
      QUIET: 'Quiet period',
      FAR: 'Far ahead',
      NEARBY: 'Homes nearby',
    } as Record<string, string>,
    autoNight: 'Set automatically',
  },
  expense: {
    title: 'New expense',
    amountHint: 'How much?',
    forWhat: 'For',
    where: 'Property',
    severalOrBusiness: 'Several properties or the business',
    when: 'When',
    saveAndNew: 'Save and add another',
    savedOne: (amount: string) => `${amount} saved`,
    remembered: 'Your last property and category are kept for next time.',
  },
};

export type ProStrings = typeof en;

const fr: ProStrings = {
  auto: {
    button: 'Prix automatiques',
    on: 'Activés',
    off: 'Désactivés',
    title: 'Prix automatiques',
    intro: 'Chaque matin, ReadyDar ajuste vos prix selon la demande : à la hausse quand les nuits se remplissent vite ou qu’un événement a lieu, à la baisse quand c’est calme. Jamais sous votre prix plancher.',
    enable: 'Ajuster les prix automatiquement',
    whole: 'Tout le logement',
    lowest: (cur: string) => `Plancher (${cur})`,
    highest: (cur: string) => `Plafond (${cur}, facultatif)`,
    yourPrice: (price: string) => `Votre prix : ${price}`,
    minStays: 'Ajuster aussi les durées minimales',
    minStaysHint: 'Raccourcit la durée minimale pour les nuits isolées et les dates de dernière minute.',
    save: 'Enregistrer',
    saved: 'Enregistré. Les prix sont mis à jour.',
    turnedOff: (n: number) => (n <= 1 ? `Désactivés. ${n} nuit revient à votre prix.` : `Désactivés. ${n} nuits reviennent à votre prix.`),
    needLowest: 'Indiquez d’abord un prix plancher pour chaque type de chambre.',
    lastRun: (when: string) => `Dernière mise à jour ${when}`,
    changed: 'Ce qui a changé',
    nothingChanged: 'Aucun prix modifié pour l’instant.',
    range: (from: string, to: string, nights: number) => (nights === 1 ? from : `${from} → ${to}`),
    proOnly: 'Les prix automatiques font partie des formules Pro et Auberge.',
    managersOnly: 'Seuls le propriétaire et les responsables changent les prix automatiques.',
    error: 'Impossible de charger les prix automatiques.',
    saveError: 'Impossible d’enregistrer les prix automatiques.',
    reasons: {
      SOLD: 'Presque complet',
      AHEAD: 'Se réserve plus vite que d’habitude',
      BEHIND: 'Se réserve moins vite que d’habitude',
      LAST_YEAR_FULL: 'Complet l’an dernier',
      EVENT: 'Événement à proximité',
      QUIET: 'Période calme',
      FAR: 'Date lointaine',
      NEARBY: 'Logements voisins',
    },
    autoNight: 'Fixé automatiquement',
  },
  expense: {
    title: 'Nouvelle dépense',
    amountHint: 'Combien ?',
    forWhat: 'Pour',
    where: 'Logement',
    severalOrBusiness: 'Plusieurs logements ou l’entreprise',
    when: 'Quand',
    saveAndNew: 'Enregistrer et en ajouter une autre',
    savedOne: (amount: string) => `${amount} enregistré`,
    remembered: 'Votre dernier logement et votre dernière catégorie sont gardés pour la prochaine fois.',
  },
};

const ar: ProStrings = {
  auto: {
    button: 'الأسعار التلقائية',
    on: 'مفعّلة',
    off: 'متوقفة',
    title: 'الأسعار التلقائية',
    intro: 'كل صباح يعدّل ReadyDar أسعارك حسب الطلب: يرفعها عندما تمتلئ الليالي بسرعة أو عند وجود حدث، ويخفضها عندما يكون الوقت هادئًا. لا تنزل أبدًا تحت أدنى سعر حدّدته.',
    enable: 'تعديل الأسعار تلقائيًا',
    whole: 'المكان كاملًا',
    lowest: (cur: string) => `أدنى سعر (${cur})`,
    highest: (cur: string) => `أعلى سعر (${cur}، اختياري)`,
    yourPrice: (price: string) => `سعرك: ${price}`,
    minStays: 'تعديل الحد الأدنى للإقامة أيضًا',
    minStaysHint: 'يقلّص الحد الأدنى للإقامة في الليالي المعزولة وتواريخ اللحظة الأخيرة.',
    save: 'حفظ',
    saved: 'تم الحفظ. تم تحديث الأسعار.',
    turnedOff: (n: number) => `متوقفة. ${arPlural(n, { one: 'ليلة واحدة عادت', two: 'ليلتان عادتا', few: 'ليالٍ عادت', many: 'ليلة عادت' })} إلى سعرك.`,
    needLowest: 'حدّد أولًا أدنى سعر لكل نوع غرفة.',
    lastRun: (when: string) => `آخر تحديث ${when}`,
    changed: 'ما تغيّر',
    nothingChanged: 'لم يتغيّر أي سعر بعد.',
    range: (from: string, to: string, nights: number) => (nights === 1 ? from : `${from} ← ${to}`),
    proOnly: 'الأسعار التلقائية متوفرة في باقتي Pro والنُزُل.',
    managersOnly: 'يغيّر الأسعار التلقائية المالك والمسؤولون فقط.',
    error: 'تعذّر تحميل الأسعار التلقائية.',
    saveError: 'تعذّر حفظ الأسعار التلقائية.',
    reasons: {
      SOLD: 'شبه ممتلئ',
      AHEAD: 'يُحجز أسرع من المعتاد',
      BEHIND: 'يُحجز أبطأ من المعتاد',
      LAST_YEAR_FULL: 'كان ممتلئًا العام الماضي',
      EVENT: 'حدث قريب',
      QUIET: 'فترة هادئة',
      FAR: 'تاريخ بعيد',
      NEARBY: 'مساكن قريبة',
    },
    autoNight: 'محدّد تلقائيًا',
  },
  expense: {
    title: 'مصروف جديد',
    amountHint: 'كم؟',
    forWhat: 'مقابل',
    where: 'العقار',
    severalOrBusiness: 'عدة عقارات أو النشاط ككل',
    when: 'متى',
    saveAndNew: 'حفظ وإضافة آخر',
    savedOne: (amount: string) => `تم حفظ ${amount}`,
    remembered: 'نحتفظ بآخر عقار وآخر فئة للمرة القادمة.',
  },
};

const all = { EN: en, FR: fr, AR: ar };

export function useProStrings(): ProStrings {
  const { lang } = useLanguage();
  return all[lang as keyof typeof all] ?? en;
}
