export type SupportedLanguageCode = "en" | "hi" | "kn" | "ta" | "te" | "ml" | "mr" | "bn";
export type AssistantLanguageOption = "auto" | SupportedLanguageCode;

export interface LanguageMeta {
  code: SupportedLanguageCode;
  name: string;
  nativeLabel: string;
  displayLabel: string;
  speechLocale: string;
}

export const SUPPORTED_LANGUAGES: LanguageMeta[] = [
  { code: "en", name: "English", nativeLabel: "English", displayLabel: "English", speechLocale: "en-IN" },
  { code: "hi", name: "Hindi", nativeLabel: "हिंदी", displayLabel: "Hindi (हिंदी)", speechLocale: "hi-IN" },
  { code: "kn", name: "Kannada", nativeLabel: "ಕನ್ನಡ", displayLabel: "Kannada (ಕನ್ನಡ)", speechLocale: "kn-IN" },
  { code: "ta", name: "Tamil", nativeLabel: "தமிழ்", displayLabel: "Tamil (தமிழ்)", speechLocale: "ta-IN" },
  { code: "te", name: "Telugu", nativeLabel: "తెలుగు", displayLabel: "Telugu (తెలుగు)", speechLocale: "te-IN" },
  { code: "ml", name: "Malayalam", nativeLabel: "മലയാളം", displayLabel: "Malayalam (മലയാളം)", speechLocale: "ml-IN" },
  { code: "mr", name: "Marathi", nativeLabel: "मराठी", displayLabel: "Marathi (मराठी)", speechLocale: "mr-IN" },
  { code: "bn", name: "Bengali", nativeLabel: "বাংলা", displayLabel: "Bengali (বাংলা)", speechLocale: "bn-IN" },
];

export const ASSISTANT_LANGUAGE_OPTIONS: { code: AssistantLanguageOption; label: string; speechLocale: string }[] = [
  { code: "auto", label: "Auto-Detect User Language", speechLocale: "en-IN" },
  ...SUPPORTED_LANGUAGES.map((l) => ({
    code: l.code as AssistantLanguageOption,
    label: l.displayLabel,
    speechLocale: l.speechLocale,
  })),
];

export function normalizeLanguageCode(lang?: string | null, fallback: SupportedLanguageCode = "en"): SupportedLanguageCode {
  const clean = (lang || "").trim().toLowerCase();
  const match = SUPPORTED_LANGUAGES.find((l) => l.code === clean || clean.startsWith(`${l.code}-`));
  return match ? match.code : fallback;
}

export function getSpeechLocale(lang?: string | null): string {
  const clean = (lang || "").trim().toLowerCase();
  if (clean === "auto") return "en-IN";
  const match = SUPPORTED_LANGUAGES.find((l) => l.code === clean || clean.startsWith(`${l.code}-`));
  return match ? match.speechLocale : "en-IN";
}

export function detectClientLanguage(text: string, fallback: SupportedLanguageCode = "en"): SupportedLanguageCode {
  const raw = (text || "").trim();
  if (!raw) return fallback;
  if (/[\u0C80-\u0CFF]/.test(raw)) return "kn";
  if (/[\u0B80-\u0BFF]/.test(raw)) return "ta";
  if (/[\u0C00-\u0C7F]/.test(raw)) return "te";
  if (/[\u0D00-\u0D7F]/.test(raw)) return "ml";
  if (/[\u0980-\u09FF]/.test(raw)) return "bn";
  if (/[\u0900-\u097F]/.test(raw)) {
    if (/(मराठी|तुम्ही|कसे|आहे|नाही|मला|माझे|काय|सांगा|उद्या|नमस्कार|ळ)/.test(raw)) return "mr";
    return "hi";
  }
  const lower = raw.toLowerCase();
  if (/\b(tamil|vanakkam|eppadi)\b/.test(lower)) return "ta";
  if (/\b(telugu|ela unnaru|cheppandi)\b/.test(lower)) return "te";
  if (/\b(malayalam|sukhamano|nanni)\b/.test(lower)) return "ml";
  if (/\b(marathi|kasa ahes|tumhi kase)\b/.test(lower)) return "mr";
  if (/\b(bengali|bangla|nomoshkar|kemon acho)\b/.test(lower)) return "bn";
  if (/\b(kannada|namaskara|hegiddira)\b/.test(lower)) return "kn";
  if (/\b(hindi|namaste|kaise ho)\b/.test(lower)) return "hi";
  if (/\b(english|in english)\b/.test(lower)) return "en";
  return fallback;
}
