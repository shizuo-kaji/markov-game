import process from "node:process";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  base: process.env.VITE_BASE_PATH || "./",
  plugins: [react()],
  // Preserve the original artwork in the repository without shipping unused assets.
  publicDir: false,
});
