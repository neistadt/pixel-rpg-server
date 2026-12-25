const safe = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A small page to read, with at most one button. It runs no scripts and can't be put inside another page. */
export function page(status: number, title: string, lines: string[], form?: { action: string; note: string; button: string }, cookie?: string): Response {
  const button = form
    ? `<form method="post" action="${safe(form.action)}"><input type="hidden" name="note" value="${safe(form.note)}"><button>${safe(form.button)}</button></form>`
    : "";
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pixel RPG</title>
<link rel="stylesheet" href="/page.css">
<main><h1>${safe(title)}</h1>${lines.map((line) => `<p>${safe(line)}</p>`).join("")}${button}</main>
</html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      // Netlify adds the headers from netlify.toml to files only.
      "Content-Security-Policy": "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
      ...(cookie ? { "Set-Cookie": cookie } : {}),
    },
  });
}
