import { useEffect, useState } from "react";
import type { IllustratorThemeId } from "@ductus/shared";
import { detectIllustratorTheme, subscribeThemeChanges } from "./cep";

export function useIllustratorTheme() {
  const [theme, setTheme] = useState<IllustratorThemeId>(() => detectIllustratorTheme());

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-ai-theme", theme);
    root.classList.remove("spectrum--darkest", "spectrum--dark", "spectrum--light");
    if (theme === "darkest") root.classList.add("spectrum--darkest");
    else if (theme === "medium-dark") root.classList.add("spectrum--dark");
    else root.classList.add("spectrum--light");
  }, [theme]);

  useEffect(() => subscribeThemeChanges(setTheme), []);
}
