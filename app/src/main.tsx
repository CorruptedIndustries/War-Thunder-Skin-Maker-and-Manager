import { createRoot } from "react-dom/client";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/fira-sans-condensed/300.css";
import "@fontsource/fira-sans-condensed/400.css";
import "@fontsource/fira-sans-condensed/500.css";
import "@fontsource/pt-sans/400.css";
import "@fontsource/pt-sans/700.css";
import { App } from "./ui/App.tsx";
import "./styles.css";
import "./game.css";

createRoot(document.getElementById("root")!).render(<App />);
