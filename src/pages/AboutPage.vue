<template>
  <div class="space-y-8 sm:space-y-10">
    <header class="flex flex-col items-center pt-2 text-center sm:pt-4">
      <span class="badge">
        <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z"
          />
        </svg>
        درباره ما
      </span>
      <h1 class="page-title mt-4">ابزارهای هوش مصنوعی آفلاین</h1>
      <p class="page-subtitle mx-auto">
        ابزاری هوشمند برای پردازش و جداسازی صدا با شتاب GPU
      </p>
    </header>

    <section class="space-y-5 sm:space-y-6">
      <div class="card relative overflow-hidden p-6 sm:p-8">
        <div class="pointer-events-none absolute -left-16 -top-20 h-56 w-56 rounded-full bg-emerald-400/15 blur-3xl dark:bg-emerald-400/10" aria-hidden="true" />
        <div class="relative">
          <span class="eyebrow">داستان ما</span>
          <h2 class="section-title mt-2 mb-4">چرا این پروژه ساخته شد؟</h2>
          <p class="mb-3 text-sm leading-8 text-slate-700 dark:text-slate-300 sm:text-base sm:leading-9">
            این پروژه با هدف ارائه ابزاری سریع و در دسترس برای پردازش صدا و جداسازی نویزه از محتوا ساخته شده. ما باور داریم که
            هوش مصنوعی باید برای همه قابل استفاده باشه، نه فقط متخصصان.
          </p>
          <p class="text-sm leading-8 text-slate-700 dark:text-slate-300 sm:text-base sm:leading-9">
            با استفاده از WebGPU و WASM، پردازش‌ها مستقیما توی سیستمت انجام می‌شن و نیازی به آپلود فایل‌هات روی سرور نیست.
            این یعنی حریم خصوصی کامل و سرعت بالاتر.
          </p>
        </div>
      </div>

      <div class="grid gap-4 sm:grid-cols-2 sm:gap-5">
        <div class="card p-5 transition duration-300 hover:-translate-y-0.5 hover:shadow-lg sm:p-6">
          <div class="icon-tile tile-amber mb-4">
            <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" />
            </svg>
          </div>
          <h3 class="mb-2 text-base font-bold text-slate-900 dark:text-white">سرعت بالا</h3>
          <p class="text-sm leading-7 text-slate-600 dark:text-slate-400">
            استفاده از شتاب GPU برای پردازش‌های سنگین و کاهش زمان انتظار
          </p>
        </div>

        <div class="card p-5 transition duration-300 hover:-translate-y-0.5 hover:shadow-lg sm:p-6">
          <div class="icon-tile tile-sky mb-4">
            <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"
              />
            </svg>
          </div>
          <h3 class="mb-2 text-base font-bold text-slate-900 dark:text-white">حریم خصوصی</h3>
          <p class="text-sm leading-7 text-slate-600 dark:text-slate-400">
            پردازش کاملا سمت کاربر و بدون ارسال هیچ فایلی به سرور
          </p>
        </div>

        <div class="card p-5 transition duration-300 hover:-translate-y-0.5 hover:shadow-lg sm:p-6">
          <div class="icon-tile tile-violet mb-4">
            <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25"
              />
            </svg>
          </div>
          <h3 class="mb-2 text-base font-bold text-slate-900 dark:text-white">دسترسی آسان</h3>
          <p class="text-sm leading-7 text-slate-600 dark:text-slate-400">
            کار مستقیم از سیستم، بدون نیاز به نصب نرم‌افزار اضافی
          </p>
        </div>

        <div class="card p-5 transition duration-300 hover:-translate-y-0.5 hover:shadow-lg sm:p-6">
          <div class="icon-tile tile-emerald mb-4">
            <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5"
              />
            </svg>
          </div>
          <h3 class="mb-2 text-base font-bold text-slate-900 dark:text-white">متن‌باز</h3>
          <p class="text-sm leading-7 text-slate-600 dark:text-slate-400">
            کد منبع شفاف و قابل بررسی برای اطمینان از امنیت
          </p>
        </div>
      </div>

      <div
        class="card relative overflow-hidden border-emerald-200/60 bg-gradient-to-bl from-emerald-50/80 via-white/80 to-sky-50/70 p-6 sm:p-8 dark:border-emerald-400/10 dark:from-emerald-950/30 dark:via-slate-900/70 dark:to-sky-950/20"
      >
        <span class="eyebrow">توسعه‌دهنده</span>
        <h2 class="section-title mt-2 mb-4">درباره توسعه‌دهنده</h2>
        <div class="flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-6">
          <div class="flex-1">
            <p class="mb-3 text-sm leading-8 text-slate-700 dark:text-slate-300 sm:text-base">
              این پروژه توسط
              <strong class="font-bold text-slate-900 dark:text-white">محمدحسین کرمی</strong>
              توسعه داده شده. من یه توسعه‌دهنده نرم‌افزار هستم.
            </p>
            <p class="text-sm leading-8 text-slate-700 dark:text-slate-300 sm:text-base">
              علاقه‌مند به تاریخ، کتاب، سفر و برنامه‌نویسی. همیشه در حال یادگیری و ساختن پروژه‌های جدید.
            </p>
          </div>
          <div class="flex-none">
            <a
              href="https://mhkarami97.ir"
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-secondary w-full sm:w-auto"
            >
              <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M12 21a9.004 9.004 0 008.716-6.747M12 21a9.004 9.004 0 01-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 017.843 4.582M12 3a8.997 8.997 0 00-7.843 4.582m15.686 0A11.953 11.953 0 0112 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0121 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0112 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 013 12c0-1.605.42-3.113 1.157-4.418"
                />
              </svg>
              <span dir="ltr">mhkarami97.ir</span>
            </a>
          </div>
        </div>
      </div>

      <div class="card p-6 sm:p-8">
        <span class="eyebrow">ارتباط</span>
        <h2 class="section-title mt-2 mb-3">تماس و بازخورد</h2>
        <p class="mb-5 text-sm leading-8 text-slate-600 dark:text-slate-400 sm:text-base">
          سوال، پیشنهاد یا مشکلی داری؟ خوشحال می‌شم بشنوم. می‌تونی از طریق سایت شخصی با من در ارتباط باشی.
        </p>
        <div class="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
          <a
            href="https://mhkarami97.ir"
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn-primary w-full sm:w-auto"
          >
            <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"
              />
            </svg>
            ارتباط از طریق سایت شخصی
          </a>
          <a
            href="https://github.com/mhkarami97"
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn-secondary w-full sm:w-auto"
          >
            <svg class="h-5 w-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill-rule="evenodd"
                d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                clip-rule="evenodd"
              />
            </svg>
            گیت‌هاب
          </a>
        </div>
      </div>
    </section>
  </div>
</template>
