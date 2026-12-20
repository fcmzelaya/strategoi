import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// The page is served by Vite on :5173 and the API runs on :3000. The browser
// only talks to Vite; Vite forwards anything under /api to the server and
// strips the /api prefix. To the browser it's one origin, so there's no CORS
// to set up, and the server needs no changes.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.API_PORT ?? 3000}`,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
  // Tests run in jsdom: a fake browser (document, window) inside Node.
  test: {
    environment: "jsdom",
  },
});
