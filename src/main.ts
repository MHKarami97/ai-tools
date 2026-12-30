import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import { modelManager } from './lib/models/manager'
import { registerServiceWorker } from './lib/registerServiceWorker'
import './lib/pwaInstaller'
import './style.css'

createApp(App).use(createPinia()).use(router).mount('#app')
registerServiceWorker()
// Hydrate already-downloaded model states from IndexedDB at startup so gated
// panels do not ask for a download that is already on the device.
void modelManager.init()
