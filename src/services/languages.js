// 角色能说的全部语种，和服务端 speak_langs.py 是同一份。
export const LANGUAGES = [
  {code: 'zh', name: '中文', native: '普通话'},
  {code: 'yue', name: '粤语', native: '廣東話'},
  {code: 'en', name: '英语', native: 'English'},
  {code: 'ja', name: '日语', native: '日本語'},
  {code: 'ko', name: '韩语', native: '한국어'},
  {code: 'ru', name: '俄语', native: 'Русский'},
  {code: 'fr', name: '法语', native: 'Français'},
  {code: 'de', name: '德语', native: 'Deutsch'},
  {code: 'es', name: '西班牙语', native: 'Español'},
  {code: 'it', name: '意大利语', native: 'Italiano'},
  {code: 'pt', name: '葡萄牙语', native: 'Português'},
  {code: 'ar', name: '阿拉伯语', native: 'العربية'},
  {code: 'th', name: '泰语', native: 'ไทย'},
  {code: 'vi', name: '越南语', native: 'Tiếng Việt'},
  {code: 'id', name: '印尼语', native: 'Bahasa Indonesia'},
  {code: 'ms', name: '马来语', native: 'Bahasa Melayu'},
  {code: 'fil', name: '菲律宾语', native: 'Filipino'},
  {code: 'hi', name: '印地语', native: 'हिन्दी'},
  {code: 'ta', name: '泰米尔语', native: 'தமிழ்'},
  {code: 'tr', name: '土耳其语', native: 'Türkçe'},
  {code: 'fa', name: '波斯语', native: 'فارسی'},
  {code: 'he', name: '希伯来语', native: 'עברית'},
  {code: 'uk', name: '乌克兰语', native: 'Українська'},
  {code: 'pl', name: '波兰语', native: 'Polski'},
  {code: 'nl', name: '荷兰语', native: 'Nederlands'},
  {code: 'el', name: '希腊语', native: 'Ελληνικά'},
  {code: 'cs', name: '捷克语', native: 'Čeština'},
  {code: 'sk', name: '斯洛伐克语', native: 'Slovenčina'},
  {code: 'hu', name: '匈牙利语', native: 'Magyar'},
  {code: 'ro', name: '罗马尼亚语', native: 'Română'},
  {code: 'bg', name: '保加利亚语', native: 'Български'},
  {code: 'hr', name: '克罗地亚语', native: 'Hrvatski'},
  {code: 'sl', name: '斯洛文尼亚语', native: 'Slovenščina'},
  {code: 'sv', name: '瑞典语', native: 'Svenska'},
  {code: 'no', name: '挪威语', native: 'Norsk'},
  {code: 'nn', name: '新挪威语', native: 'Nynorsk'},
  {code: 'da', name: '丹麦语', native: 'Dansk'},
  {code: 'fi', name: '芬兰语', native: 'Suomi'},
  {code: 'ca', name: '加泰罗尼亚语', native: 'Català'},
  {code: 'af', name: '南非语', native: 'Afrikaans'},
];

const LINE = /(^|\n)([ \t]*语言[ \t]*[：:][ \t]*)([^\n]*)/;

/** 人设里「语言：俄语」这一行 → 语种。没写是中文。 */
export function personaLanguage(persona) {
  const m = String(persona || '').match(LINE);
  const v = m ? m[3].trim().toLowerCase() : '';
  if (!v) return LANGUAGES[0];
  return (
    LANGUAGES.find(l => v === l.code || v === l.name || v === l.native.toLowerCase()) ||
    LANGUAGES.find(l => v.includes(l.name) || v.includes(l.name.replace(/语$/, '文'))) ||
    LANGUAGES.find(l => v.includes(l.native.toLowerCase())) ||
    LANGUAGES[0]
  );
}

/** 朗读用的语种代码。 */
export function parseSpeakLang(persona) {
  return personaLanguage(persona).code;
}

/** 把选好的语种写进人设。已有那一行就改，没有就插在「说话风格」前。 */
export function withLanguage(persona, code) {
  const lang = LANGUAGES.find(l => l.code === code) || LANGUAGES[0];
  const line = `语言：${lang.name}`;
  const text = String(persona || '');
  if (LINE.test(text)) return text.replace(LINE, (all, br) => br + line);
  if (/说话风格\s*[：:]/.test(text)) {
    return text.replace(/(说话风格\s*[：:])/, (all, head) => `${line}\n${head}`);
  }
  return text ? `${line}\n${text}` : line;
}

export function searchLanguages(q) {
  const t = String(q || '').trim().toLowerCase().replace(/文$/, '语');
  if (!t) return LANGUAGES;
  return LANGUAGES.filter(
    l => l.name.includes(t) || l.native.toLowerCase().includes(t) || l.code === t,
  );
}
