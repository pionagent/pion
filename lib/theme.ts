// Day/night theme constants, shared by the theme toggle (client), the layout's head script and the Privacy
// section. The theme lives on <html data-theme="day"> (night is the default) and is remembered in localStorage.

export const THEME_STORAGE_KEY = "pion-theme";

/** Runs in <head> before the page paints. Any storage error simply leaves the default night theme. */
export const THEME_INIT_SCRIPT = `(function(){try{if(localStorage.getItem("${THEME_STORAGE_KEY}")==="day")document.documentElement.setAttribute("data-theme","day")}catch(e){}})();`;
