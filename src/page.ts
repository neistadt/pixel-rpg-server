const safe = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

interface Form {
  action: string;
  /** What goes along unseen. */
  hidden: Record<string, string>;
  /** Something to type. */
  field?: { name: string; label: string };
  button: string;
}

/** A small page to read, with a few links and at most one form. It runs no scripts and can't be put inside another page. */
export function page(status: number, title: string, lines: string[], more: { links?: [to: string, text: string][]; form?: Form; cookie?: string } = {}): Response {
  const { links = [], form, cookie } = more;
  const hidden = Object.entries(form?.hidden ?? {}).map(([name, value]) => `<input type="hidden" name="${safe(name)}" value="${safe(value)}">`);
  const field = form?.field ? `<label>${safe(form.field.label)}<input name="${safe(form.field.name)}" required maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>` : "";
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Faethorne</title>
<link rel="stylesheet" href="/page.css">
<main><h1>${safe(title)}</h1>${lines.map((line) => `<p>${safe(line)}</p>`).join("")}${links
    .map(([to, text]) => `<a class="button" href="${safe(to)}" rel="nofollow">${safe(text)}</a>`)
    .join("")}${form ? `<form method="post" action="${safe(form.action)}">${hidden.join("")}${field}<button>${safe(form.button)}</button></form>` : ""}</main>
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
