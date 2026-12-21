export interface Feature {
  readonly path: string
  readonly name: string
  readonly label: string
  readonly description: string
  readonly showInNav: boolean
  readonly showInHome: boolean
  readonly load: () => Promise<unknown>
}

export const features: readonly Feature[] = [
  {
    path: '/',
    name: 'home',
    label: 'خانه',
    description: 'نمای کلی و دسترسی سریع',
    showInNav: false,
    showInHome: false,
    load: () => import('@/pages/HomePage.vue'),
  },
  {
    path: '/tts',
    name: 'tts',
    label: 'تبدیل متن به گفتار',
    description: 'سنتز گفتار فارسی با کلون صدا',
    showInNav: false,
    showInHome: true,
    load: () => import('@/pages/TtsPage.vue'),
  },
  {
    path: '/stt',
    name: 'stt',
    label: 'تبدیل ویس به متن',
    description: 'تبدیل ویس به متن و دیکته زنده فارسی، سبک و آفلاین',
    showInNav: false,
    showInHome: true,
    load: () => import('@/pages/SttPage.vue'),
  },
  {
    path: '/splitter',
    name: 'splitter',
    label: 'جداسازی صدا',
    description: 'جداسازی وکال و ابزارها از فایل صوتی',
    showInNav: false,
    showInHome: true,
    load: () => import('@/pages/SplitterPage.vue'),
  },
  {
    path: '/normalizer',
    name: 'normalizer',
    label: 'نرمال‌سازی متن فارسی',
    description: 'اصلاح حروف، اعداد، نیم‌فاصله و علائم نگارشی متن فارسی',
    showInNav: false,
    showInHome: true,
    load: () => import('@/pages/NormalizerPage.vue'),
  },
  {
    path: '/spellcheck',
    name: 'spellcheck',
    label: 'غلط‌یاب املایی فارسی',
    description: 'یافتن واژه‌های مشکوک و پیشنهاد اصلاح با دیکشنری لیلک',
    showInNav: false,
    showInHome: true,
    load: () => import('@/pages/SpellCheckerPage.vue'),
  },
  {
    path: '/bgremove',
    name: 'bgremove',
    label: 'حذف پس‌زمینه تصویر',
    description: 'حذف خودکار پس‌زمینه عکس و دریافت PNG شفاف',
    showInNav: false,
    showInHome: true,
    load: () => import('@/pages/BgRemovePage.vue'),
  },
  {
    path: '/depth',
    name: 'depth',
    label: 'تخمین عمق تصویر',
    description: 'ساخت نقشه عمق از یک تصویر و برجسته‌سازی اشیا',
    showInNav: false,
    showInHome: true,
    load: () => import('@/pages/DepthPage.vue'),
  },
  {
    path: '/tinyava',
    name: 'tinyava',
    label: 'تبدیل متن به گفتار Tiny Ava',
    description: 'تبدیل سریع متن فارسی و انگلیسی به گفتار با مدل سبک Tiny Ava',
    showInNav: false,
    showInHome: true,
    load: () => import('@/pages/TinyAvaPage.vue'),
  },
  {
    path: '/settings',
    name: 'settings',
    label: 'تنظیمات',
    description: 'مدیریت مدل‌ها و کش',
    showInNav: false,
    showInHome: false,
    load: () => import('@/pages/SettingsPage.vue'),
  },
  {
    path: '/history',
    name: 'history',
    label: 'تاریخچه',
    description: 'تاریخچه همه ابزارها؛ ادامه یا ویرایش کارها',
    showInNav: false,
    showInHome: false,
    load: () => import('@/pages/HistoryPage.vue'),
  },
  {
    path: '/about',
    name: 'about',
    label: 'درباره',
    description: 'درباره ما',
    showInNav: false,
    showInHome: false,
    load: () => import('@/pages/AboutPage.vue'),
  },
  {
    path: '/offline',
    name: 'offline',
    label: 'آفلاین',
    description: 'راهنمای استفاده بدون اینترنت',
    showInNav: false,
    showInHome: false,
    load: () => import('@/pages/OfflinePage.vue'),
  },
]
