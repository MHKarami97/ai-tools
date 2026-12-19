<script setup lang="ts">
import { useRoute } from 'vue-router'
import { useThemeStore } from '@/stores/theme'

interface NavItem {
  to: string
  label: string
  shortLabel: string
  desc: string
  paths: string[]
  dock: boolean
}

const navItems: NavItem[] = [
  {
    to: '/',
    label: 'خانه',
    shortLabel: 'خانه',
    desc: 'نمای کلی ابزارها',
    dock: true,
    paths: ['M2.25 12l8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25'],
  },
  {
    to: '/tts',
    label: 'متن به گفتار',
    shortLabel: 'گفتار',
    desc: 'تبدیل متن فارسی به صدا با کلون صدا',
    dock: true,
    paths: ['M19.114 5.636a9 9 0 010 12.728M16.463 8.288a5.25 5.25 0 010 7.424M6.75 8.25l4.72-4.72a.75.75 0 011.28.53v15.88a.75.75 0 01-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.01 9.01 0 012.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75z'],
  },
  {
    to: '/stt',
    label: 'ویس به متن',
    shortLabel: 'دیکته',
    desc: 'دیکته و تبدیل فایل صوتی به متن فارسی',
    dock: true,
    paths: ['M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z'],
  },
  {
    to: '/splitter',
    label: 'جداسازی صدا',
    shortLabel: 'جداسازی',
    desc: 'تفکیک صدای خواننده از موسیقی و ساخت ویدئو',
    dock: true,
    paths: ['M9 9l10.5-3m0 6.553v3.75a2.25 2.25 0 01-1.632 2.163l-1.32.377a1.803 1.803 0 11-.99-3.467l2.31-.66a2.25 2.25 0 001.632-2.163zm0 0V2.25L9 5.25v10.303m0 0v3.75a2.25 2.25 0 01-1.632 2.163l-1.32.377a1.803 1.803 0 01-.99-3.467l2.31-.66A2.25 2.25 0 009 15.553z'],
  },
  {
    to: '/history',
    label: 'تاریخچه',
    shortLabel: 'تاریخچه',
    desc: 'ادامه یا ویرایش کارهای قبلی',
    dock: false,
    paths: ['M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z'],
  },
  {
    to: '/settings',
    label: 'تنظیمات',
    shortLabel: 'تنظیمات',
    desc: 'مدیریت مدل‌ها، کش و فضای ذخیره‌سازی',
    dock: true,
    paths: [
      'M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z',
      'M15 12a3 3 0 11-6 0 3 3 0 016 0z',
    ],
  },
  {
    to: '/about',
    label: 'درباره',
    shortLabel: 'درباره',
    desc: 'درباره ما و توسعه‌دهنده',
    dock: false,
    paths: ['M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z'],
  },
]

const dockItems = navItems.filter((item) => item.dock)

const route = useRoute()
const themeStore = useThemeStore()

function isActive(to: string): boolean {
  if (to === '/') return route.path === '/'
  return route.path === to || route.path.startsWith(`${to}/`)
}

function toggleTheme(): void {
  themeStore.toggle()
}
</script>

<template>
  <header
    class="sticky top-0 z-40 border-b border-slate-200/70 bg-white/80 backdrop-blur-xl dark:border-white/5 dark:bg-slate-950/75"
    style="padding-top: env(safe-area-inset-top)"
  >
    <div class="shell flex h-16 items-center gap-3">
      <RouterLink
        to="/"
        class="group flex shrink-0 items-center gap-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950"
        aria-label="AI Tools — صفحه خانه"
      >
        <span class="icon-tile tile-emerald h-10 w-10 rounded-xl transition-transform duration-300 group-hover:scale-105">
          <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456z"
            />
          </svg>
        </span>
        <span class="flex flex-col leading-tight">
          <span class="text-base font-extrabold tracking-tight text-slate-900 dark:text-white" dir="ltr">AI Tools</span>
          <span class="hidden text-[10px] font-medium text-slate-500 dark:text-slate-400 sm:block">هوش مصنوعی آفلاین</span>
        </span>
      </RouterLink>

      <nav class="mx-auto hidden min-w-0 flex-1 items-center justify-center gap-1 lg:flex" aria-label="ناوبری اصلی">
        <RouterLink
          v-for="item in navItems"
          :key="item.to"
          :to="item.to"
          class="whitespace-nowrap rounded-xl px-3 py-2 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          :class="
            isActive(item.to)
              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/5 dark:hover:text-white'
          "
          :aria-current="isActive(item.to) ? 'page' : undefined"
        >
          {{ item.label }}
        </RouterLink>
      </nav>

      <div class="mr-auto flex items-center gap-2 lg:mr-0">
        <button
          type="button"
          class="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white/70 text-slate-600 transition hover:border-emerald-300 hover:text-emerald-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:border-emerald-400/40 dark:hover:text-emerald-300"
          :aria-label="themeStore.theme === 'dark' ? 'تغییر به تم روشن' : 'تغییر به تم تاریک'"
          :title="themeStore.theme === 'dark' ? 'تم روشن' : 'تم تاریک'"
          @click="toggleTheme"
        >
          <svg
            v-if="themeStore.theme === 'dark'"
            class="h-5 w-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z"
            />
          </svg>
          <svg
            v-else
            class="h-5 w-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z"
            />
          </svg>
        </button>
      </div>
    </div>
  </header>

  <nav
    aria-label="ناوبری موبایل"
    class="fixed inset-x-3 z-40 mx-auto max-w-md rounded-[1.6rem] border border-white/60 bg-white/75 p-1.5 shadow-[0_18px_45px_-12px_rgba(15,23,42,0.35)] backdrop-blur-2xl supports-[backdrop-filter]:bg-white/65 lg:hidden dark:border-white/10 dark:bg-slate-900/75 dark:shadow-[0_18px_45px_-10px_rgba(0,0,0,0.7)] dark:supports-[backdrop-filter]:bg-slate-900/65"
    style="bottom: calc(0.7rem + env(safe-area-inset-bottom))"
  >
    <ul class="flex items-stretch gap-0.5">
      <li v-for="item in dockItems" :key="item.to" class="min-w-0 flex-1">
        <RouterLink
          :to="item.to"
          class="flex min-h-14 flex-col items-center justify-center gap-1 rounded-[1.15rem] px-1 py-1.5 text-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          :class="
            isActive(item.to)
              ? 'bg-gradient-to-b from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-600/30 dark:from-emerald-400 dark:to-teal-500 dark:text-emerald-950'
              : 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-800 active:scale-95 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-slate-100'
          "
          :aria-current="isActive(item.to) ? 'page' : undefined"
        >
          <svg class="h-[1.15rem] w-[1.15rem] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
            <path
              v-for="(d, index) in item.paths"
              :key="index"
              stroke-linecap="round"
              stroke-linejoin="round"
              :d="d"
            />
          </svg>
          <span class="max-w-full truncate text-[10px] font-bold leading-none">{{ item.shortLabel }}</span>
        </RouterLink>
      </li>
    </ul>
  </nav>
</template>
