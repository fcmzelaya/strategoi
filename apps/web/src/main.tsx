import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// The entry point: find <div id="root"> in index.html and let React draw <App /> in it.
// StrictMode runs extra checks in development (it runs effects twice to
// catch ones that don't clean up after themselves).
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
