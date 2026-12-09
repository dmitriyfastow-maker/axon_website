// 10.12.2026: template fonts are served from our own origin (SIL OFL 1.1, public/fonts/g/OFL.txt) — no request to
// Google Fonts, so a visitor's IP is not sent to a third party. Generated from public/fonts/g/map.json.
const MAP: Record<string, string> = {
 "Cormorant+Garamond:ital,wght@0,500;0,600;1,500&family=Manrope:wght@400;500;700": "/fonts/g/b9baa3fc27bd.css",
 "Lora:ital,wght@0,600;0,700;1,600&family=Manrope:wght@400;500;700": "/fonts/g/0e8418ae9e0c.css",
 "Manrope:wght@400;500;600;700;800": "/fonts/g/ace335fe7e88.css",
 "Playfair+Display:ital,wght@0,600;0,700;1,600&family=Nunito:wght@400;600;700": "/fonts/g/d4b3c62b7aac.css",
 "Unbounded:wght@500;700;800&family=Inter:wght@400;500;700": "/fonts/g/8744f98665ba.css"
};
/** Local stylesheet for a template's font set; null → the page falls back to system fonts, never to an external host. */
export const fontCss = (q: string): string | null => MAP[q] ?? null;
export const fontLink = (q: string): string => { const h = fontCss(q); return h ? `<link rel="stylesheet" href="${h}">` : ''; };
