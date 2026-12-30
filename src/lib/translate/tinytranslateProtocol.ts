export const TINYTRANSLATE_CACHE_NAME = 'tinytranslate-assets-v1';
export const TINYTRANSLATE_REMOTE_BASE = 'https://dkaraush.github.io/tinytranslate/models/';
export const TINYTRANSLATE_ASSET_BASE = `${(import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')}tinytranslate/`;

export interface TinyTranslateLanguage {
  readonly code: string;
  readonly label: string;
}

export const TINYTRANSLATE_LANGUAGES: readonly TinyTranslateLanguage[] = [
  { code: 'en', label: 'انگلیسی' },
  { code: 'fa', label: 'فارسی' },
  { code: 'ar', label: 'عربی' },
  { code: 'ru', label: 'روسی' },
  { code: 'zh', label: 'چینی' },
  { code: 'uk', label: 'اوکراینی' },
  { code: 'uz', label: 'ازبکی' },
  { code: 'es', label: 'اسپانیایی' },
  { code: 'tr', label: 'ترکی استانبولی' },
  { code: 'de', label: 'آلمانی' },
  { code: 'fr', label: 'فرانسوی' },
  { code: 'vi', label: 'ویتنامی' },
  { code: 'id', label: 'اندونزیایی' },
  { code: 'ko', label: 'کره‌ای' },
  { code: 'pt', label: 'پرتغالی' },
  { code: 'it', label: 'ایتالیایی' },
  { code: 'pl', label: 'لهستانی' },
  { code: 'he', label: 'عبری' },
  { code: 'ja', label: 'ژاپنی' },
  { code: 'sr', label: 'صربی' },
  { code: 'my', label: 'برمه‌ای' },
  { code: 'ro', label: 'رومانیایی' },
  { code: 'nl', label: 'هلندی' },
  { code: 'cs', label: 'چکی' },
  { code: 'th', label: 'تایلندی' },
  { code: 'el', label: 'یونانی' },
  { code: 'sk', label: 'اسلواکی' },
  { code: 'bg', label: 'بلغاری' },
  { code: 'be', label: 'بلاروسی' },
  { code: 'hu', label: 'مجاری' },
  { code: 'bn', label: 'بنگالی' },
  { code: 'km', label: 'خمری' },
  { code: 'ms', label: 'مالایی' },
  { code: 'hi', label: 'هندی' },
  { code: 'kk', label: 'قزاقی' },
  { code: 'hr', label: 'کروات' },
  { code: 'az', label: 'آذربایجانی' },
  { code: 'tg', label: 'تاجیکی' },
  { code: 'am', label: 'امهری' },
  { code: 'no', label: 'نروژی' },
  { code: 'sv', label: 'سوئدی' },
  { code: 'fi', label: 'فنلاندی' },
  { code: 'da', label: 'دانمارکی' },
  { code: 'ky', label: 'قرقیزی' },
  { code: 'hy', label: 'ارمنی' },
  { code: 'ca', label: 'کاتالانی' },
  { code: 'bs', label: 'بوسنیایی' },
  { code: 'lt', label: 'لیتوانیایی' },
  { code: 'ur', label: 'اردو' },
  { code: 'mt', label: 'مالتی' },
  { code: 'ka', label: 'گرجی' },
  { code: 'sl', label: 'اسلوونیایی' },
  { code: 'mn', label: 'مغولی' },
  { code: 'lv', label: 'لتونیایی' },
  { code: 'mk', label: 'مقدونی' },
  { code: 'af', label: 'آفریکانس' },
  { code: 'et', label: 'استونیایی' },
  { code: 'sq', label: 'آلبانیایی' },
  { code: 'ku', label: 'کردی' },
  { code: 'mr', label: 'مراتی' },
  { code: 'ta', label: 'تامیلی' },
  { code: 'te', label: 'تلوگویی' },
  { code: 'ml', label: 'مالایالامی' },
  { code: 'si', label: 'سینهالی' },
  { code: 'tk', label: 'ترکمنی' },
  { code: 'kn', label: 'کانادا' },
  { code: 'pa', label: 'پنجابی' },
  { code: 'gu', label: 'گجراتی' },
  { code: 'or', label: 'اودیا' },
  { code: 'as', label: 'آسامی' },
  { code: 'lo', label: 'لائو' },
  { code: 'is', label: 'ایسلندی' },
  { code: 'tt', label: 'تاتاری' },
  { code: 'ba', label: 'باشقیری' },
  { code: 'yue', label: 'کانتونی' },
  { code: 'tl', label: 'تاگالوگ' },
  { code: 'gl', label: 'گالیسیایی' },
  { code: 'so', label: 'سومالیایی' },
  { code: 'cy', label: 'ولزی' },
  { code: 'jv', label: 'جاوه‌ای' },
  { code: 'ps', label: 'پشتو' },
  { code: 'ne', label: 'نپالی' },
];

export interface TinyTranslateVariant {
  readonly id: number;
  readonly label: string;
}

export const TINYTRANSLATE_VARIANTS: Readonly<Record<string, readonly TinyTranslateVariant[]>> = {
  pt: [
    { id: 0, label: 'برزیل (پیش‌فرض)' },
    { id: 1, label: 'پرتغال' },
  ],
  sr: [
    { id: 0, label: 'سیریلیک (پیش‌فرض)' },
    { id: 1, label: 'لاتین' },
  ],
  uz: [
    { id: 0, label: 'لاتین (پیش‌فرض)' },
    { id: 1, label: 'سیریلیک' },
  ],
  ar: [
    { id: 0, label: 'عربی معیار (پیش‌فرض)' },
    { id: 1, label: 'مصری' },
    { id: 2, label: 'شامی' },
    { id: 3, label: 'خلیجی' },
  ],
  zh: [
    { id: 0, label: 'ساده‌شده (پیش‌فرض)' },
    { id: 1, label: 'سنتی تایوان' },
    { id: 2, label: 'سنتی هنگ‌کنگ' },
  ],
  es: [
    { id: 0, label: 'آمریکای لاتین (پیش‌فرض)' },
    { id: 1, label: 'اسپانیا' },
    { id: 2, label: 'آرژانتین' },
  ],
  en: [
    { id: 0, label: 'انگلیسی آمریکایی (پیش‌فرض)' },
    { id: 1, label: 'انگلیسی بریتانیایی' },
    { id: 2, label: 'استرالیایی' },
    { id: 3, label: 'کانادایی' },
  ],
  de: [
    { id: 0, label: 'آلمان (پیش‌فرض)' },
    { id: 1, label: 'اتریش' },
    { id: 2, label: 'سوئیس' },
  ],
  fr: [
    { id: 0, label: 'فرانسه (پیش‌فرض)' },
    { id: 1, label: 'کانادا (کبک)' },
  ],
};

export interface TinyTranslateControl {
  readonly formality?: number;
  readonly speaker?: number;
  readonly listener?: number;
  readonly variant?: number;
}

export function buildTinyTranslateCtrl(control: TinyTranslateControl = {}): number {
  const formality = control.formality ?? 0;
  const speaker = control.speaker ?? 0;
  const listener = control.listener ?? 0;
  const variant = control.variant ?? 0;
  return (formality | speaker | listener | ((variant & 7) << 7)) >>> 0;
}

export function languageLabel(code: string): string {
  return TINYTRANSLATE_LANGUAGES.find((language) => language.code === code)?.label ?? code;
}

export const TINYTRANSLATE_HELPER_SOURCE = `
onmessage = ev => {
  const w = ev.data;
  const e = new WebAssembly.Instance(w.mod, {
    env: { memory: w.memory, parallel_for: () => { throw new Error("nested parallel step"); } }
  }).exports;
  e.__stack_pointer.value = w.top; e.__wasm_init_tls(w.tls);
  postMessage("up");
  const ctl = w.ctl, runTask = e[w.name + "_web_task"]; let seen = 0;
  for (;;) {
    for (let k = 0; Atomics.load(ctl, 0) === seen; k++) if (k > w.spin) Atomics.wait(ctl, 0, seen);
    seen = Atomics.load(ctl, 0);
    const n = ctl[1], task = ctl[4], ctx = ctl[5];
    for (;;) { const i = Atomics.add(ctl, 2, 1); if (i >= n) break; runTask(task, ctx, i); }
    Atomics.add(ctl, 3, 1); Atomics.notify(ctl, 3);
  }
};`;

export const TINYTRANSLATE_CORE_FILE = 'core.ttpack.gz';

export interface TinyTranslatePackRequest {
  readonly file: string;
  readonly kind: 'lang' | 'in' | 'out';
  readonly lang: string;
}

export function packsForPair(src: string, tgt: string): readonly TinyTranslatePackRequest[] {
  const packs: TinyTranslatePackRequest[] = [];
  if (src === tgt) return packs;
  packs.push({ file: `${src}.ttpack.gz`, kind: 'lang', lang: src });
  packs.push({ file: `${src}_in.ttpack.gz`, kind: 'in', lang: src });
  if (tgt !== src) packs.push({ file: `${tgt}.ttpack.gz`, kind: 'lang', lang: tgt });
  packs.push({ file: `${tgt}_out.ttpack.gz`, kind: 'out', lang: tgt });
  return packs;
}

export type TinyTranslateWorkerRequest =
  | {
      readonly type: 'init';
      readonly wasm: ArrayBuffer;
      readonly mt: ArrayBuffer | null;
      readonly threads: number;
      readonly helper: string;
    }
  | { readonly type: 'core'; readonly buf: ArrayBuffer }
  | { readonly type: 'pack'; readonly kind: 'lang' | 'in' | 'out'; readonly lang: string; readonly buf: ArrayBuffer }
  | {
      readonly type: 'translate';
      readonly id: number;
      readonly src: string;
      readonly tgt: string;
      readonly text: string;
      readonly ctrl: number;
    };

export type TinyTranslateWorkerResponse =
  | { readonly type: 'ready'; readonly threads: number }
  | { readonly type: 'core-loaded' }
  | { readonly type: 'pack-loaded'; readonly kind: 'lang' | 'in' | 'out'; readonly lang: string }
  | { readonly type: 'partial'; readonly id: number; readonly text: string; readonly steps: number; readonly ms: number }
  | {
      readonly type: 'done';
      readonly id: number;
      readonly text: string;
      readonly ms: number;
      readonly loadMs: number;
      readonly firstMs: number;
      readonly steps: number;
    }
  | { readonly type: 'error'; readonly id?: number; readonly message: string };
