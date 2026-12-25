import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Tests render real components into jsdom, a pretend browser inside Node.
export default defineConfig({
  plugins: [react()],
  test: { environment: "jsdom" },
});
