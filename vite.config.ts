import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Büyük modülleri ayrı chunk'lara böl: ilk yükleme, önbellekleme ve yeniden derleme hafifler.
        manualChunks(id) {
          const file = id.replace(/\\/g, '/');
          if (file.includes('/node_modules/')) {
            if (file.includes('/lucide-react/')) return 'icons';
            if (/\/node_modules\/(react|react-dom|scheduler)\//.test(file)) return 'react';
            return 'vendor';
          }
          if (file.includes('/src/shared/catalog')) return 'catalog';
          if (file.includes('/src/shared/i18n')) return 'i18n';
          if (file.includes('/src/renderer/uiIcons')) return 'ui-icons';
          return undefined;
        },
      },
    },
  },
});
