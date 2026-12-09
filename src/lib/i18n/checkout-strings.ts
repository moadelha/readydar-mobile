import { useLanguage } from './language-context';

/** Home's checkouts list (EN/FR/AR): the alerts for tight turnovers and late checkouts. */
const en = {
  outAt: (time: string) => `Out ${time}`,
  lateOut: (time: string | null) => (time ? `Late checkout ${time}` : 'Late checkout'),
  /** After "Same-day turnover · ": when the next guest arrives. */
  nextIn: (time: string) => `next guest ${time}`,
  nextInEarly: (time: string) => `next guest early ${time}`,
  turnovers: (n: number) => (n === 1 ? '1 same-day turnover' : `${n} same-day turnovers`),
  lates: (n: number) => (n === 1 ? '1 late checkout' : `${n} late checkouts`),
  alertToday: 'Today',
  alertTomorrow: 'Tomorrow',
  alertHint: 'Check the cleaner has enough time.',
};

type CheckoutStrings = typeof en;

const fr: CheckoutStrings = {
  outAt: (time) => `Départ ${time}`,
  lateOut: (time) => (time ? `Départ tardif ${time}` : 'Départ tardif'),
  nextIn: (time) => `arrivée ${time}`,
  nextInEarly: (time) => `arrivée anticipée ${time}`,
  turnovers: (n) => (n === 1 ? '1 rotation le jour même' : `${n} rotations le jour même`),
  lates: (n) => (n === 1 ? '1 départ tardif' : `${n} départs tardifs`),
  alertToday: "Aujourd'hui",
  alertTomorrow: 'Demain',
  alertHint: "Vérifiez que l'équipe de ménage a assez de temps.",
};

const ar: CheckoutStrings = {
  outAt: (time) => `المغادرة ${time}`,
  lateOut: (time) => (time ? `مغادرة متأخرة ${time}` : 'مغادرة متأخرة'),
  nextIn: (time) => `الضيف التالي ${time}`,
  nextInEarly: (time) => `الضيف التالي مبكرًا ${time}`,
  turnovers: (n) => (n === 1 ? 'تسليم واحد في نفس اليوم' : `${n} تسليمات في نفس اليوم`),
  lates: (n) => (n === 1 ? 'مغادرة متأخرة واحدة' : `${n} مغادرات متأخرة`),
  alertToday: 'اليوم',
  alertTomorrow: 'غدًا',
  alertHint: 'تأكد من أن عامل التنظيف لديه وقت كافٍ.',
};

const STRINGS = { EN: en, FR: fr, AR: ar };

export function useCheckoutStrings(): CheckoutStrings {
  const { lang } = useLanguage();
  return STRINGS[lang] ?? en;
}
