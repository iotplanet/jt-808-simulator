import { licenseAssets } from "../license-assets";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig({ plugins: [tailwindcss(), licenseAssets("desktop")], server: { port: 1420, strictPort: true } });
