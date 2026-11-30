/** 지원 대상 언어 */
export const TRANSLATE_LANGS: Record<string, string> = {
  ko: '한국어',
  en: 'English',
  ja: '日本語',
  zh: '中文(简体)',
  es: 'Español',
  vi: 'Tiếng Việt',
};

export const MAX_TRANSLATE_LENGTH = 20000; // 본문 번역 총 상한(비용 보호)
