/**
 * Theme bootstrap, shared by the server layout and the client toggle (no "use client":
 * a Server Component can only read plain values from a non-client module).
 *
 * Preference "light" | "dark" is stored under THEME_KEY; absent means "follow the OS".
 * The script resolves it onto <html data-theme> synchronously in <head>, before first paint,
 * and keeps it in sync when the OS theme changes or another tab changes the preference.
 */
export const THEME_KEY = "ahas:theme";

export const THEME_SCRIPT = `(function(){try{var d=document.documentElement,k=${JSON.stringify(THEME_KEY)},m=window.matchMedia("(prefers-color-scheme: dark)");function a(){var p=null;try{p=localStorage.getItem(k)}catch(e){}var t=p==="light"||p==="dark"?p:(m.matches?"dark":"light");d.setAttribute("data-theme",t)}a();m.addEventListener&&m.addEventListener("change",a);window.addEventListener("storage",function(e){if(e.key===k)a()})}catch(e){}})()`;
