export type Locale = string;
/** Texte FR/EN d'un visuel : tr(locale, 'bonjour', 'hello'). */
export const tr = (locale: Locale, fr: string, en: string) => (locale === 'en' ? en : fr);
