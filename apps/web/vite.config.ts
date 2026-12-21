import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // The Cortex server (npm run dev -w @cortex/server) listens on 8080
    // (API_PORT moves it, for running several checkouts side by side).
    proxy: { "/api": `http://localhost:${process.env.API_PORT ?? 8080}` },
  },
});
