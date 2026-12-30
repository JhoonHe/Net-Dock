import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { initTheme } from "./state/theme";
import "./styles/tokens.css";

initTheme();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
