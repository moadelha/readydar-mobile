import { useLanguage } from './language-context';

/** Strings for the redesigned Properties list and More screen. */
const en = {
  search: (n: number) => `Search ${n} properties`,
  all: 'All',
  toClean: 'To clean',
  occupied: 'Occupied',
  ready: 'Ready',
  noMatch: 'No property matches.',
  beds: (n: number) => (n === 0 ? 'studio' : `${n} bd`),
  staying: (name: string, day: string) => `${name} staying · leaves ${day}`,
  arrivesToday: (name: string, time: string | null) => (time ? `${name} arrives ${time}` : `${name} arrives today`),
  nextOn: (name: string, day: string) => `Next: ${name}, ${day}`,
  free: 'Nothing booked',
  infoMissing: 'Guest info to finish',
  // More
  everyDay: 'Every day',
  setUpOnce: 'Set up once',
  account: 'Account',
  roleOwner: 'Owner',
  roleManager: 'Manager',
  roleStaff: 'Team',
  propertiesCount: (n: number) => (n === 1 ? '1 property' : `${n} properties`),
  checkoutsToday: (n: number) => `${n} today`,
  toAnswer: (n: number) => `${n} to answer`,
  cleaners: 'Cleaners',
  cleanersDesc: 'Who cleans each property, on WhatsApp',
  profileLang: 'Profile & language',
  profileLangDesc: 'Your account, language, notifications, log out',
};

type Strings = typeof en;

const fr: Strings = {
  search: (n) => `Rechercher parmi ${n} logements`,
  all: 'Tous',
  toClean: 'À nettoyer',
  occupied: 'Occupés',
  ready: 'Prêts',
  noMatch: 'Aucun logement ne correspond.',
  beds: (n) => (n === 0 ? 'studio' : `${n} ch.`),
  staying: (name, day) => `${name} sur place · part ${day}`,
  arrivesToday: (name, time) => (time ? `${name} arrive à ${time}` : `${name} arrive aujourd’hui`),
  nextOn: (name, day) => `Prochain : ${name}, ${day}`,
  free: 'Rien de réservé',
  infoMissing: 'Infos voyageurs à compléter',
  everyDay: 'Chaque jour',
  setUpOnce: 'À régler une fois',
  account: 'Compte',
  roleOwner: 'Propriétaire',
  roleManager: 'Gestionnaire',
  roleStaff: 'Équipe',
  propertiesCount: (n) => (n <= 1 ? `${n} logement` : `${n} logements`),
  checkoutsToday: (n) => `${n} aujourd’hui`,
  toAnswer: (n) => `${n} à répondre`,
  cleaners: 'Agents d’entretien',
  cleanersDesc: 'Qui nettoie chaque logement, sur WhatsApp',
  profileLang: 'Profil et langue',
  profileLangDesc: 'Votre compte, la langue, les notifications, déconnexion',
};

const ar: Strings = {
  search: (n) => `ابحث في ${n} عقارات`,
  all: 'الكل',
  toClean: 'للتنظيف',
  occupied: 'مشغول',
  ready: 'جاهز',
  noMatch: 'لا يوجد عقار مطابق.',
  beds: (n) => (n === 0 ? 'استوديو' : `${n} غرف`),
  staying: (name, day) => `${name} مقيم · يغادر ${day}`,
  arrivesToday: (name, time) => (time ? `${name} يصل ${time}` : `${name} يصل اليوم`),
  nextOn: (name, day) => `التالي: ${name}، ${day}`,
  free: 'لا حجوزات',
  infoMissing: 'معلومات الضيوف غير مكتملة',
  everyDay: 'كل يوم',
  setUpOnce: 'إعداد لمرة واحدة',
  account: 'الحساب',
  roleOwner: 'المالك',
  roleManager: 'مدير',
  roleStaff: 'الفريق',
  propertiesCount: (n) => (n === 1 ? 'عقار واحد' : `${n} عقارات`),
  checkoutsToday: (n) => `${n} اليوم`,
  toAnswer: (n) => `${n} للرد`,
  cleaners: 'عمال النظافة',
  cleanersDesc: 'من ينظف كل عقار، عبر واتساب',
  profileLang: 'الملف الشخصي واللغة',
  profileLangDesc: 'حسابك، اللغة، الإشعارات، تسجيل الخروج',
};

export function useListStrings(): Strings {
  const { lang } = useLanguage();
  return lang === 'FR' ? fr : lang === 'AR' ? ar : en;
}
