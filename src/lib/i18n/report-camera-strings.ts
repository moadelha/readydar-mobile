import { useLanguage } from './language-context';

/**
 * Strings for the cleaning-report camera, the big photo view and the
 * "check before sending" screen. Kept apart from dictionary.ts so this
 * feature can ship without touching the shared dictionary.
 */
const en = {
  photoN: (room: string, n: number) => `${room} · photo ${n}`,
  done: 'Done',
  close: 'Close the camera',
  shutter: 'Take a photo',
  undoLast: 'Remove the last photo',
  saved: 'Saved',
  cameraError: 'The photo could not be taken. Try again.',
  addPhoto: (room: string) => `Take a photo of ${room}`,
  tapHint: 'Tap the green square for each photo. ✕ removes one.',
  checkAndFinish: (n: number) => (n === 1 ? 'Check the photo and finish' : `Check the ${n} photos and finish`),
  reviewTitle: 'Check before sending',
  reviewSubtitle: (n: number) => (n === 1 ? '1 photo · tap it to see it big' : `${n} photos · tap one to see it big`),
  missingTitle: (rooms: string) => `No photo yet: ${rooms}`,
  missingBody: 'You can send anyway, or add one.',
  send: 'Send the report',
  keepShooting: 'Keep taking photos',
  waitUploads: (n: number) => (n === 1 ? 'Sending 1 photo…' : `Sending ${n} photos…`),
  ofCount: (room: string, i: number, n: number) => `${room} · ${i} of ${n}`,
  delete: 'Delete',
  keep: 'Keep',
  back: 'Back',
};

type Strings = typeof en;

const fr: Strings = {
  photoN: (room, n) => `${room} · photo ${n}`,
  done: 'Terminé',
  close: 'Fermer l’appareil photo',
  shutter: 'Prendre une photo',
  undoLast: 'Retirer la dernière photo',
  saved: 'Enregistrée',
  cameraError: 'La photo n’a pas pu être prise. Réessayez.',
  addPhoto: (room) => `Prendre une photo : ${room}`,
  tapHint: 'Touchez le carré vert pour chaque photo. ✕ en retire une.',
  checkAndFinish: (n) => (n === 1 ? 'Vérifier la photo et terminer' : `Vérifier les ${n} photos et terminer`),
  reviewTitle: 'Vérifier avant d’envoyer',
  reviewSubtitle: (n) => (n === 1 ? '1 photo · touchez-la pour l’agrandir' : `${n} photos · touchez-en une pour l’agrandir`),
  missingTitle: (rooms) => `Pas encore de photo : ${rooms}`,
  missingBody: 'Vous pouvez envoyer quand même, ou en ajouter une.',
  send: 'Envoyer le rapport',
  keepShooting: 'Continuer les photos',
  waitUploads: (n) => (n === 1 ? 'Envoi d’1 photo…' : `Envoi de ${n} photos…`),
  ofCount: (room, i, n) => `${room} · ${i} sur ${n}`,
  delete: 'Supprimer',
  keep: 'Garder',
  back: 'Retour',
};

const ar: Strings = {
  photoN: (room, n) => `${room} · الصورة ${n}`,
  done: 'تم',
  close: 'إغلاق الكاميرا',
  shutter: 'التقاط صورة',
  undoLast: 'حذف آخر صورة',
  saved: 'تم الحفظ',
  cameraError: 'تعذر التقاط الصورة. حاول مرة أخرى.',
  addPhoto: (room) => `التقاط صورة: ${room}`,
  tapHint: 'اضغط على المربع الأخضر لكل صورة. ✕ لحذف صورة.',
  checkAndFinish: (n) => (n === 1 ? 'راجع الصورة وأنهِ' : `راجع الصور (${n}) وأنهِ`),
  reviewTitle: 'راجع قبل الإرسال',
  reviewSubtitle: (n) => (n === 1 ? 'صورة واحدة · اضغط عليها لتكبيرها' : `${n} صور · اضغط على صورة لتكبيرها`),
  missingTitle: (rooms) => `لا توجد صورة بعد: ${rooms}`,
  missingBody: 'يمكنك الإرسال على أي حال، أو إضافة صورة.',
  send: 'إرسال التقرير',
  keepShooting: 'متابعة التصوير',
  waitUploads: (n) => (n === 1 ? 'جارٍ إرسال صورة واحدة…' : `جارٍ إرسال ${n} صور…`),
  ofCount: (room, i, n) => `${room} · ${i} من ${n}`,
  delete: 'حذف',
  keep: 'إبقاء',
  back: 'رجوع',
};

export function useReportCameraStrings(): Strings {
  const { lang } = useLanguage();
  return lang === 'FR' ? fr : lang === 'AR' ? ar : en;
}
