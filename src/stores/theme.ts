import { ref } from 'vue'
import { defineStore } from 'pinia'

export type Theme = 'light' | 'dark'

const THEME_COLORS: Record<Theme, string> = {
  light: '#f4f7fb',
  dark: '#060b16',
}

function syncThemeColor(next: Theme): void {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[next])
}

export const useThemeStore = defineStore('theme', () => {
  const theme = ref<Theme>(document.documentElement.classList.contains('dark') ? 'dark' : 'light')
  syncThemeColor(theme.value)

  function apply(next: Theme) {
    theme.value = next
    document.documentElement.classList.toggle('dark', next === 'dark')
    localStorage.setItem('theme', next)
    syncThemeColor(next)
  }

  function toggle() {
    apply(theme.value === 'dark' ? 'light' : 'dark')
  }

  return { theme, toggle }
})
