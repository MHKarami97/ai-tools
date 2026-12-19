# AI Tools

مجموعه‌ای از ابزارهای هوش مصنوعی که **کاملا داخل مرورگر** اجرا می‌شوند؛ بدون سرور و بدون آپلود فایل. مدل‌ها یک‌بار دانلود و در مرورگر کش می‌شوند و بعد از آن برنامه به‌صورت PWA آفلاین هم کار می‌کند.

## ابزارها

### تبدیل متن به گفتار فارسی (TTS)
- پورت مرورگری موتور ONNX مدل Pocket-TTS برای زبان فارسی.
- مراحل: نرمال‌سازی متن فارسی، تبدیل به فونم (G2P)، توکنایز با SentencePiece، تولید latent با flow-LM، و دیکد صدا با Mimi decoder.
- کلون صدا از روی یک نمونه مرجع (حداکثر ۵ ثانیه) با Mimi encoder.
- تولید جمله‌به‌جمله با نوار پیشرفت، تنظیم سرعت (pace) و دو حالت برنامه‌ریزی متن (`normal` و `pack`).
- امکان سنتز مستقیم از فونم لاتین.
- کل استنتاج در یک Web Worker انجام می‌شود تا رابط کاربری قفل نشود.

### تبدیل ویس به متن فارسی (STT)
- دو موتور تشخیص گفتار در مرورگر:
  - **TinyASR فارسی (سبک، حدود ۳۶ مگابایت):** مناسب دستگاه‌های ضعیف و موبایل، بدون نیاز به WebGPU و با پشتیبانی از حالت چندنخی در WASM.
  - **Whisper Large v3 Turbo Persian (حدود ۵۶۰ مگابایت):** دقیق‌تر، با مدل ONNX مرورگری `mehrshadjavid/whisper-large-v3-turbo-persian-ONNX` (ساخته‌شده از `givia/whisper-large-v3-turbo-persian`) و اجرای WebGPU (q4f16/q4) با بازگشت خودکار به WASM (q8).
- تبدیل فایل صوتی (MP3، WAV، M4A، OGG، FLAC و…) به متن قابل ویرایش، کپی و دانلود TXT.
- دیکته زنده با میکروفون: صحبت کنید و متن همان لحظه روی صفحه نوشته می‌شود؛ با توقف ضبط، متن نهایی قابل ویرایش و ذخیره در تاریخچه است.
- نوار پیشرفت، نمایش وضعیت، امکان لغو عملیات و ذخیره/ادامه در تاریخچه.
- مدل‌های TinyASR و Whisper فقط بار اول دانلود و در مرورگر (Cache API) کش می‌شوند تا اجرای بعدی آفلاین باشد.
- TinyASR فقط از زبان فارسی پشتیبانی می‌کند؛ کد و مدل‌های آن از پروژه `dkaraush/tinyasr` با مجوز GPL-3.0 هستند.

### جداکننده صدا (Voice Splitter)
- جداسازی صدای خواننده از موسیقی با مدل htdemucs و کتابخانه `demucs-web` (روی `onnxruntime-web`).
- اجرای مدل با WebGPU و در صورت نبودن، WASM.
- ورودی MP3، WAV، M4A، OGG (و FLAC)؛ ورودی به ۴۴٫۱ کیلوهرتز تبدیل می‌شود.
- دو خروجی WAV: صدای خواننده و موسیقی بی‌کلام (مجموع drums، bass و other).
- دانلود مدل (حدود ۱۷۲ مگابایت) فقط بار اول انجام می‌شود و در IndexedDB کش می‌ماند.
- امکان لغو پردازش در حین اجرا.

## حریم خصوصی
- فایل‌های صوتی و متن‌ها هیچ‌جا ارسال نمی‌شوند و همه‌چیز روی دستگاه کاربر پردازش می‌شود.
- تنها ترافیک شبکه، دانلود اولیه فایل‌های مدل (از Hugging Face و فایل‌های موتور TinyASR در مخزن پروژه) است.

## فناوری‌ها
- Vue 3 + TypeScript + Vite
- PWA با Service Worker و پشتیبانی آفلاین
- `onnxruntime-web` (WebGPU / WASM)
- `demucs-web` برای جداسازی صدا
- Web Worker و IndexedDB برای پردازش و کش مدل

## ساختار پروژه

```text
src/
  components/   کامپوننت‌های مشترک و پنل‌های ابزارها
  composables/  توابع ترکیبی Vue
  config/       تنظیمات برنامه
  lib/
    tts/        موتور TTS (engine، G2P، نرمال‌سازی، DSP، دانلود مدل)
    stt/        کلاینت، پروتکل و موتورهای تبدیل ویس به متن (Whisper و TinyASR) و ضبط میکروفون
    splitter/   کلاینت، تایپ‌ها و کش مدل جداکننده
    ort/        راه‌اندازی onnxruntime-web
    npz.ts      خواندن فایل‌های NPZ
  pages/        صفحه‌ها (خانه، TTS، تبدیل ویس به متن، جداکننده، تنظیمات، آفلاین)
  router/       مسیریابی
  stores/       state برنامه
  workers/      ورکرهای TTS، تبدیل ویس به متن و Splitter
```

## راه‌اندازی

پیش‌نیاز: Node.js نسخه LTS.

```bash
npm install
npm run dev
```

برای ساخت نسخه نهایی:

```bash
npm run build
```

نام دقیق اسکریپت‌ها را در `package.json` ببینید.

## مدل‌ها

| ابزار | مدل‌ها | منبع | ذخیره‌سازی |
|---|---|---|---|
| TTS | flow، encoder، decoder، وزن‌ها، sentencepiece، g2p (ONNX/NPZ) | Hugging Face (مسیر در `src/lib/tts/modelRegistry.ts`) | IndexedDB |
| Splitter | htdemucs (ONNX) | آدرس پیش‌فرض `demucs-web` | IndexedDB |
| تبدیل ویس به متن | Whisper Large v3 Turbo Persian (ONNX: q4f16/q4/q8) | `mehrshadjavid/whisper-large-v3-turbo-persian-ONNX` در Hugging Face | Cache API مرورگر (transformers.js) |
| تبدیل ویس به متن | TinyASR فارسی (`fa.tzf.gz` حدود ۳۶ مگابایت، به‌صورت دو بخش `fa.tzf.gz.part1` و `fa.tzf.gz.part2` هر کدام زیر ۲۵ مگابایت) + Silero VAD + tinypar | `public/tinyasr` (برگرفته از `dkaraush/tinyasr`، مجوز GPL-3.0) | Cache API مرورگر (`tinyasr-assets-v1`) |

- برای نمایش نوار پیشرفت و زمان تقریبی دانلود، حجم فایل‌های TTS در `modelRegistry.ts` تخمینی است و باید با حجم واقعی فایل‌ها هماهنگ شود.
- پاک‌کردن کش از صفحه مربوط به هر ابزار یا از تنظیمات مرورگر ممکن است.

## محدودیت‌ها و نکات فنی
- تولید chunkهای TTS پشت‌سرهم و در یک ورکر انجام می‌شود (نسخه Python از thread pool استفاده می‌کند)، بنابراین سنتز متن‌های طولانی کندتر است.
- نویز نمونه‌برداری TTS با PRNG داخلی تولید می‌شود؛ خروجی از نظر آماری معادل نسخه Python است ولی بیت‌به‌بیت یکسان نیست.
- جداسازی صدا روی دستگاه‌های بدون WebGPU با WASM اجرا می‌شود و برای فایل‌های طولانی زمان‌بر است.
- اجرای WebGPU و multi-thread WASM به مرورگر و دسترسی به `SharedArrayBuffer` (هدرهای COOP/COEP) بستگی دارد.

## مشارکت
1. برنچ جدید از `main` بسازید (`feat/...` یا `fix/...`).
2. تغییرات را در کامیت‌های کوچک و مشخص ثبت کنید.
3. پروژه را build کنید و ابزار مربوطه را دستی تست کنید.
4. Pull Request باز کنید.

## منابع
- پروژه اولیه Voice Splitter: [MHKarami97/Voice-Splitter](https://github.com/MHKarami97/Voice-Splitter)
- `demucs-web` و `onnxruntime-web` برای اجرای مدل‌ها در مرورگر
- [dkaraush/tinyasr](https://github.com/dkaraush/tinyasr) برای تشخیص سبک گفتار فارسی (مجوز GPL-3.0؛ فایل مجوز در `public/tinyasr/LICENSE`)