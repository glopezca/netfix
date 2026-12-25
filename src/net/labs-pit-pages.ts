/**
 * 0.135.0: the pages of the Compañía Minera Hondaroca (the Apache chapter's labs, labs-pit.ts), as the dwarves' designer
 * left them in /home/admin/web-pit: the main site, the error pages, the administration ledger and the wiki. Plain data.
 */

/** The site's style sheet: the error pages use the same file, copied to /var/www/error (it must look the same). */
export const PIT_CSS = `:root {
  --roca: #2b2622;
  --veta: #c8962e;
  --carbon: #171412;
  --cal: #efe6d6;
}
body { margin: 0; font-family: Georgia, serif; background: var(--cal); color: var(--roca); }
header { background: var(--carbon); color: var(--veta); padding: 1.2em 2em; border-bottom: 6px solid var(--veta); }
header a { color: var(--cal); margin-right: 1.2em; }
main { max-width: 46em; margin: 2em auto; padding: 0 1em; line-height: 1.5; }
h1, h2 { color: var(--carbon); }
.aviso { border-left: 6px solid var(--veta); background: #fff8e8; padding: .6em 1em; }
footer { text-align: center; font-size: .9em; color: #6b5f52; padding: 2em; }
`;

const page = (title: string, body: string, css = '/css/pit.css'): string => `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>${title}</title>
<link rel="stylesheet" href="${css}">
</head>
<body>
<header><strong>Compañía Minera Hondaroca</strong> · <a href="http://pit.dwf/">Inicio</a><a href="http://pit.dwf/galerias.html">Galerías</a><a href="http://pit.dwf/contacto.html">Contacto</a></header>
<main>
${body}
</main>
<footer>Compañía Minera Hondaroca · Montaña de Hondaroca, galería 1 · pit.dwf</footer>
</body>
</html>
`;

/** The main site (lab apache-sitio): /home/admin/web-pit/sitio → /var/www/pit. */
export const PIT_SITE: Readonly<Record<string, string>> = {
  'index.html': page('Compañía Minera Hondaroca', `<h1>Compañía Minera Hondaroca</h1>
<p>Desde hace nueve generaciones, los enanos de Hondaroca sacamos de la montaña hierro, cobre, plata y alguna gema que otra.
Trabajamos con contrato, pesamos en público y entibamos cada galería antes de pisarla.</p>
<p class="aviso">Turnos de visita para gremios y comerciantes: los jueves, en la galería 1.</p>
<h2>Qué ofrecemos</h2>
<ul><li>Mineral en bruto y fundido, con tasación certificada.</li><li>Galerías bajo contrato para otros gremios.</li><li>Forja por encargo en el taller de Thorin.</li></ul>`),
  'galerias.html': page('Galerías · Compañía Minera Hondaroca', `<h1>Galerías</h1>
<p>Cada galería tiene su veta, su capataz y su registro de grisú.</p>
<ul><li><strong>Galería 1</strong> · Hierro y cobre · entrada y báscula.</li><li><strong>Galería 4</strong> · Plata · solo con farol cerrado.</li><li><strong>Galería 7</strong> · Gemas · bajo contrato del gremio de joyeros.</li></ul>`),
  'contacto.html': page('Contacto · Compañía Minera Hondaroca', `<h1>Contacto</h1>
<p>Balin, administrador: en la báscula de la galería 1, de sol a sol.</p>
<p>Pedidos de forja: pregunta por Thorin en el taller.</p>`),
  'css/pit.css': PIT_CSS,
};

/** The error pages (lab apache-errores): /home/admin/web-pit/error → /var/www/error, with /error/pit.css. */
export const PIT_ERRORS: Readonly<Record<string, string>> = {
  '404.html': page('Derrumbe · 404', `<h1>Derrumbe en esta galería (404)</h1>
<p class="aviso">La página que buscas no existe o quedó bajo las piedras.</p>
<p><a href="http://pit.dwf/">Vuelve a la entrada de la mina</a>.</p>`, '/error/pit.css'),
  '403.html': page('Paso cerrado · 403', `<h1>Paso cerrado (403)</h1>
<p class="aviso">Esta galería es solo para el personal de la mina.</p>
<p><a href="http://pit.dwf/">Vuelve a la entrada de la mina</a>.</p>`, '/error/pit.css'),
};

/** The administration site (lab apache-admin): /home/admin/web-pit/admin → /var/www/admin, behind Basic authentication. */
export const PIT_ADMIN: Readonly<Record<string, string>> = {
  'index.html': page('Administración · Compañía Minera Hondaroca', `<h1>Libro de cuentas</h1>
<table><tr><th>Semana</th><th>Mineral</th><th>Peso</th><th>Cobrado</th></tr>
<tr><td>51</td><td>Hierro</td><td>12 carretadas</td><td>360 monedas</td></tr>
<tr><td>51</td><td>Plata</td><td>3 sacos</td><td>540 monedas</td></tr>
<tr><td>52</td><td>Cobre</td><td>8 carretadas</td><td>200 monedas</td></tr></table>
<p class="aviso">Solo para Balin y los capataces.</p>`),
};

const wikiPage = (title: string, body: string): string => page(`${title} · Wiki de la mina`, `<p><a href="http://wiki.pit.dwf/">Wiki de la mina</a> › ${title}</p>
<h1>${title}</h1>
${body}`);

/** The wiki (lab apache-wiki): the classic concepts a mountain dwarf deals with at work. /home/admin/web-pit/wiki → /var/www/wiki. */
export const PIT_WIKI: Readonly<Record<string, string>> = {
  'index.html': page('Wiki de la mina', `<h1>Wiki de la mina</h1>
<p>Lo que todo enano de Hondaroca tiene que saber antes de bajar a la galería, explicado por los capataces.</p>
<ul>
<li><a href="vetas.html">Vetas y filones</a>: dónde está el mineral y cómo seguirlo.</li>
<li><a href="entibado.html">Entibado</a>: que la galería no se nos caiga encima.</li>
<li><a href="grisu.html">Grisú y ventilación</a>: el gas que no se ve.</li>
<li><a href="tasacion.html">Pesaje y tasación</a>: cuánto vale lo que sale.</li>
<li><a href="contratos.html">Contratos y gremios</a>: con quién trabajamos y cómo.</li>
</ul>`),
  'vetas.html': wikiPage('Vetas y filones', `<p>Una <strong>veta</strong> es una grieta de la roca rellena de mineral; un <strong>filón</strong>, una veta lo bastante gruesa para explotarla.
Se sigue con el pico a favor de la inclinación y se marca en el plano de la galería con su ley (cuánto mineral lleva cada carretada).</p>`),
  'entibado.html': wikiPage('Entibado', `<p>El <strong>entibado</strong> son los marcos de madera (o de hierro, en las galerías nuevas) que sostienen techo y paredes.
Ningún enano pasa de la última entiba sin que el capataz la haya revisado. Si cruje, se sale primero y se pregunta después.</p>`),
  'grisu.html': wikiPage('Grisú y ventilación', `<p>El <strong>grisú</strong> es un gas que sale de la roca, no huele y arde con una chispa.
Por eso en las galerías de plata solo se usa farol cerrado, y los ventiladores de fuelle no se paran nunca durante el turno.</p>`),
  'tasacion.html': wikiPage('Pesaje y tasación', `<p>Todo lo que sale de la mina se pesa en la báscula de la galería 1, delante del comprador.
La <strong>tasación</strong> fija la ley del mineral con una muestra fundida; el precio se apunta en el libro de cuentas.</p>`),
  'contratos.html': wikiPage('Contratos y gremios', `<p>La compañía trabaja por <strong>contrato</strong>: cada galería cedida a otro gremio tiene su plazo, su porcentaje y su capataz responsable.
Los contratos se firman en la báscula, con dos testigos y el sello de la compañía.</p>`),
};

/** Thorin's biography (lab apache-userdir), as he left it in his home: it has to end up in ~/public_html/index.html. */
export const THORIN_BIO = page('Thorin · Maestro forjador', `<h1>Thorin, maestro forjador de Hondaroca</h1>
<p>Nací en la galería 4, entre el ruido de los fuelles. Aprendí a forjar con mi abuelo y hoy llevo el taller de la compañía:
picos, entibas de hierro y alguna corona por encargo.</p>
<p class="aviso">Encargos de forja: los martes y los jueves, en el taller junto a la báscula.</p>`);
