import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import App from "./App";
import { connectBackend } from "./backend";

connectBackend().then(async backend => {
  const info = await backend.getInfo();
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App backend={backend} initialInfo={info} />
    </React.StrictMode>,
  );
});
