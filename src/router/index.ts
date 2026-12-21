import { createRouter, createWebHistory } from "vue-router";
import { features } from "@/config/features";

const DEFAULT_TITLE =
  "ابزارهای هوش مصنوعی آفلاین فارسی · صدا، متن و تصویر";
const DEFAULT_DESCRIPTION =
  "ابزارهای هوش مصنوعی فارسی برای صدا، متن و تصویر: تبدیل متن به گفتار با کلون صدا، تبدیل ویس به متن، جداسازی صدا، خلاصه‌سازی، ترجمه، تشخیص متن از تصویر، حذف پس‌زمینه، تشخیص چهره و ناشناس‌سازی اطلاعات شخصی. همهٔ پردازش‌ها روی دستگاه شما و بدون آپلود فایل انجام می‌شود.";
const SITE_ORIGIN = "https://ai-tools.mhkarami97.ir";
const DEFAULT_ROBOTS =
  "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1";

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: features.map((feature) => ({
    path: feature.path,
    name: feature.name,
    component: feature.load as () => Promise<never>,
    meta: {
      title:
        feature.name === "home"
          ? DEFAULT_TITLE
          : `${feature.label} · ابزارهای هوش مصنوعی آفلاین`,
      description:
        feature.name === "home" ? DEFAULT_DESCRIPTION : feature.description,
      robots:
        ["offline", "settings", "history"].includes(feature.name)
          ? "noindex, follow"
          : DEFAULT_ROBOTS,
    },
  })),
  scrollBehavior(to, _from, savedPosition) {
    if (savedPosition) return savedPosition;
    if (to.hash) return { el: to.hash, behavior: "smooth" };
    return { top: 0 };
  },
});

router.afterEach((to) => {
  const title = (to.meta?.title as string | undefined) || DEFAULT_TITLE;
  const description =
    (to.meta?.description as string | undefined) || DEFAULT_DESCRIPTION;
  const robots = (to.meta?.robots as string | undefined) || DEFAULT_ROBOTS;
  const canonicalHref = `${SITE_ORIGIN}${to.path === "/" ? "/" : to.path}`;

  document.title = title;

  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) metaDesc.setAttribute("content", description);

  const metaRobots = document.querySelector('meta[name="robots"]');
  if (metaRobots) metaRobots.setAttribute("content", robots);

  const ogTitle = document.querySelector('meta[property="og:title"]');
  if (ogTitle) ogTitle.setAttribute("content", title);

  const ogDesc = document.querySelector('meta[property="og:description"]');
  if (ogDesc) ogDesc.setAttribute("content", description);

  const ogUrl = document.querySelector('meta[property="og:url"]');
  if (ogUrl) ogUrl.setAttribute("content", canonicalHref);

  const twitterTitle = document.querySelector('meta[name="twitter:title"]');
  if (twitterTitle) twitterTitle.setAttribute("content", title);

  const twitterDesc = document.querySelector('meta[name="twitter:description"]');
  if (twitterDesc) twitterDesc.setAttribute("content", description);

  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical) canonical.setAttribute("href", canonicalHref);
});
