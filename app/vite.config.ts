import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** Set when a second copy of the project runs beside the first (see crates/devserver): it then keeps its own cache and may borrow the packages through a link. */
const page = process.env.HANGAR_PAGE;

export default defineConfig({
  plugins: [react()],
  ...(page ? { cacheDir: ".vite", resolve: { preserveSymlinks: true } } : {}),
  server: { port: Number(page ?? 5197), strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: { target: "esnext", chunkSizeWarningLimit: 2000 },
});
