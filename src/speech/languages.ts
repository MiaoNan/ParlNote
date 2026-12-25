export const languages = [
  { code: 'fr-FR', name: 'French', label: 'French (France)', flag: '🇫🇷' },
  { code: 'fr-CA', name: 'French', label: 'French (Canada)', flag: '🇨🇦' },
  { code: 'en-US', name: 'English', label: 'English (US)', flag: '🇺🇸' },
  { code: 'zh-CN', name: 'Chinese', label: 'Chinese (Mandarin)', flag: '🇨🇳' },
  { code: 'ja-JP', name: 'Japanese', label: 'Japanese', flag: '🇯🇵' },
  { code: 'ko-KR', name: 'Korean', label: 'Korean', flag: '🇰🇷' },
]

export const languageName = (code: string) => languages.find(item => item.code === code)?.name ?? code
