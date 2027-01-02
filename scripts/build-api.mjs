// Gói server/chamCong.ts cùng các hàm tính công dùng chung của app thành api/cham-cong.js cho Vercel.
import { build } from 'esbuild';

await build({
  entryPoints: ['server/chamCong.ts'],
  outfile: 'api/cham-cong.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  jsx: 'automatic',
  external: ['@supabase/supabase-js'],
  define: { 'import.meta.env': '{}' },
  legalComments: 'none',
  banner: {
    js: `// FILE TỰ TẠO từ server/chamCong.ts bằng "npm run build:api". Không sửa trực tiếp.
// Các hàm dùng chung với trình duyệt cần localStorage và giờ Việt Nam.
process.env.TZ = 'Asia/Ho_Chi_Minh';
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });`,
  },
});
