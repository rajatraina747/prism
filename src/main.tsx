import "./i18n";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { ringsForKeysOnly } from "./lib/focus-ring";
import { initTheme } from "./lib/theme";

initTheme();
ringsForKeysOnly();

createRoot(document.getElementById("root")!).render(<App />);
