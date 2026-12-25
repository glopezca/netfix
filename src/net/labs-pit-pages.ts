/**
 * 0.135.0, rewritten in 0.136.0: the pages of the Compañía Minera Hondaroca (the Apache chapter's labs, labs-pit.ts), as
 * the dwarves' designer left them in /home/admin/web-pit: the main site, the error pages and the administration site.
 * Every page is HTML5 (doctype, lang, charset, viewport, header/nav/main/footer), with its site's style sheet and
 * pictures (labs-pit-art.ts). The wiki and Thorin's page are in labs-pit-wiki.ts. Plain data.
 */
import { CART_SVG, CAVE_IN_SVG, GALLERIES_SVG, GATE_SVG, LEDGER_SVG, LOGO_SVG } from './labs-pit-art.ts';

/** The palette and layout every site of the mine shares; each site adds its own touches. */
export const PIT_BASE_CSS = `:root {
  --roca: #2b2622;
  --veta: #c8962e;
  --carbon: #171412;
  --cal: #efe6d6;
  --cobre: #b4693a;
}
* { box-sizing: border-box; }
body { margin: 0; font-family: Georgia, "Times New Roman", serif; background: var(--cal); color: var(--roca); line-height: 1.55; }
header { display: flex; flex-wrap: wrap; align-items: center; gap: 1em; background: var(--carbon); color: var(--veta); padding: .8em 2em; border-bottom: 6px solid var(--veta); }
header .marca { display: flex; align-items: center; gap: .6em; color: var(--veta); font-weight: bold; text-decoration: none; }
nav a { color: var(--cal); margin-right: 1.2em; }
nav a[aria-current="page"] { color: var(--veta); }
main { max-width: 48em; margin: 2em auto; padding: 0 1em; }
h1, h2 { color: var(--carbon); line-height: 1.2; }
figure { margin: 1.5em 0; }
figure img { max-width: 100%; height: auto; border: 3px solid var(--roca); }
figcaption { font-size: .9em; color: #6b5f52; }
.aviso { border-left: 6px solid var(--veta); background: #fff8e8; padding: .6em 1em; }
table { border-collapse: collapse; width: 100%; }
th, td { border-bottom: 1px solid #cdbfa8; padding: .4em; text-align: left; }
footer { text-align: center; font-size: .9em; color: #6b5f52; padding: 2em; border-top: 1px solid #cdbfa8; }
`;

/** The main site's (and the error pages') style sheet. */
export const PIT_CSS = `${PIT_BASE_CSS}.portada { display: grid; grid-template-columns: 2fr 1fr; gap: 1.5em; align-items: center; }
@media (max-width: 40em) { .portada { grid-template-columns: 1fr; } }
`;

/** A page of the mine's websites: `base` is where its site keeps css/ and img/ (/ for a site, /error/ for the errors). */
export interface PitPage {
  readonly title: string;
  readonly css: string;
  readonly logo: string;
  readonly site: string;
  readonly nav: readonly (readonly [string, string])[];
  readonly current?: string;
  readonly body: string;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export function pitPage(p: PitPage): string {
  const nav = p.nav.map(([href, label]) => `<a href="${href}"${href === p.current ? ' aria-current="page"' : ''}>${label}</a>`).join('\n      ');
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(p.title)}</title>
  <link rel="stylesheet" href="${p.css}">
</head>
<body>
  <header>
    <a class="marca" href="http://pit.dwf/"><img src="${p.logo}" alt="Emblema de la Compañía Minera Hondaroca" width="48" height="48"> ${p.site}</a>
    <nav aria-label="Principal">
      ${nav}
    </nav>
  </header>
  <main>
${p.body}
  </main>
  <footer>
    <p>Compañía Minera Hondaroca · Montaña de Hondaroca, galería 1 · <a href="http://pit.dwf/">pit.dwf</a></p>
  </footer>
</body>
</html>
`;
}

const SITE_NAV = [['/', 'Inicio'], ['/galerias.html', 'Galerías'], ['/contacto.html', 'Contacto'], ['http://wiki.pit.dwf/', 'Wiki']] as const;
const site = (title: string, current: string, body: string): string =>
  pitPage({ title, css: '/css/pit.css', logo: '/img/logo.svg', site: 'Compañía Minera Hondaroca', nav: SITE_NAV, current, body });

/** The main site (lab apache-sitio): /home/admin/web-pit/sitio → /var/www/pit. */
export const PIT_SITE: Readonly<Record<string, string>> = {
  'index.html': site('Compañía Minera Hondaroca', '/', `    <section class="portada">
      <div>
        <h1>Compañía Minera Hondaroca</h1>
        <p>Desde hace nueve generaciones, los enanos de Hondaroca sacamos de la montaña hierro, cobre, plata y alguna gema que otra.
        Trabajamos con contrato, pesamos en público y entibamos cada galería antes de pisarla.</p>
      </div>
      <img src="/img/vagoneta.svg" alt="Vagoneta llena de mineral junto a un pico" width="240" height="160">
    </section>
    <p class="aviso">Turnos de visita para gremios y comerciantes: los jueves, en la galería 1.</p>
    <h2>Qué ofrecemos</h2>
    <ul>
      <li>Mineral en bruto y fundido, con tasación certificada.</li>
      <li>Galerías bajo contrato para otros gremios.</li>
      <li>Forja por encargo en el taller de Thorin.</li>
    </ul>`),
  'galerias.html': site('Galerías · Compañía Minera Hondaroca', '/galerias.html', `    <h1>Galerías</h1>
    <p>Cada galería tiene su veta, su capataz y su registro de grisú.</p>
    <figure>
      <img src="/img/galerias.svg" alt="Corte de la montaña con las galerías 1, 4 y 7 cruzadas por la veta" width="480" height="240">
      <figcaption>Corte de la montaña: la veta baja en diagonal y cruza las tres galerías.</figcaption>
    </figure>
    <table>
      <thead><tr><th>Galería</th><th>Mineral</th><th>Notas</th></tr></thead>
      <tbody>
        <tr><td>Galería 1</td><td>Hierro y cobre</td><td>Entrada y báscula</td></tr>
        <tr><td>Galería 4</td><td>Plata</td><td>Solo con farol cerrado</td></tr>
        <tr><td>Galería 7</td><td>Gemas</td><td>Bajo contrato del gremio de joyeros</td></tr>
      </tbody>
    </table>`),
  'contacto.html': site('Contacto · Compañía Minera Hondaroca', '/contacto.html', `    <h1>Contacto</h1>
    <address>
      <p>Balin, administrador: en la báscula de la galería 1, de sol a sol.</p>
      <p>Pedidos de forja: pregunta por Thorin en el taller o mira <a href="/~thorin/">su página</a>.</p>
    </address>`),
  'css/pit.css': PIT_CSS,
  'img/logo.svg': LOGO_SVG,
  'img/galerias.svg': GALLERIES_SVG,
  'img/vagoneta.svg': CART_SVG,
};

const ERROR_NAV = [['http://pit.dwf/', 'Inicio'], ['http://wiki.pit.dwf/', 'Wiki']] as const;
const errorPage = (title: string, heading: string, picture: string, alt: string, text: string): string => pitPage({
  title, css: '/error/pit.css', logo: '/error/img/logo.svg', site: 'Compañía Minera Hondaroca', nav: ERROR_NAV, body: `    <h1>${heading}</h1>
    <figure>
      <img src="/error/img/${picture}" alt="${alt}" width="320" height="180">
    </figure>
    <p class="aviso">${text}</p>
    <p><a href="http://pit.dwf/">Vuelve a la entrada de la mina</a>.</p>`,
});

/**
 * The error pages (lab apache-errores): /home/admin/web-pit/error → /var/www/error, served at /error on every site of
 * the server (a global Alias). Their style sheet is the main site's, copied to /var/www/error/pit.css.
 */
export const PIT_ERRORS: Readonly<Record<string, string>> = {
  '404.html': errorPage('Derrumbe · 404', 'Derrumbe en esta galería (404)', 'derrumbe.svg', 'Galería cortada por un derrumbe',
    'La página que buscas no existe o quedó bajo las piedras.'),
  '403.html': errorPage('Paso cerrado · 403', 'Paso cerrado (403)', 'reja.svg', 'Reja cerrada con candado en la entrada de una galería',
    'Esta galería es solo para el personal de la mina.'),
  '401.html': errorPage('Acceso restringido · 401', 'Acceso restringido (401)', 'reja.svg', 'Reja cerrada con candado en la entrada de una galería',
    'Para entrar aquí hace falta el usuario y la clave de un capataz.'),
  'img/logo.svg': LOGO_SVG,
  'img/derrumbe.svg': CAVE_IN_SVG,
  'img/reja.svg': GATE_SVG,
};

export const PIT_ADMIN_CSS = `${PIT_BASE_CSS}header { background: var(--roca); }
.cifras { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1em; }
.cifras p { background: #fff8e8; border-top: 4px solid var(--cobre); padding: .6em; margin: 0; }
`;

const ADMIN_NAV = [['/', 'Libro de cuentas'], ['/turnos.html', 'Turnos']] as const;
const adminPage = (title: string, current: string, body: string): string =>
  pitPage({ title, css: '/css/admin.css', logo: '/img/logo.svg', site: 'Administración de la mina', nav: ADMIN_NAV, current, body });

/** The administration site (lab apache-admin): /home/admin/web-pit/admin → /var/www/admin, behind Basic authentication. */
export const PIT_ADMIN: Readonly<Record<string, string>> = {
  'index.html': adminPage('Libro de cuentas · Administración', '/', `    <h1>Libro de cuentas</h1>
    <figure>
      <img src="/img/libro.svg" alt="Libro de cuentas abierto junto a una balanza" width="240" height="140">
    </figure>
    <section class="cifras" aria-label="Resumen de la semana 52">
      <p><strong>20</strong> carretadas</p><p><strong>3</strong> sacos de plata</p><p><strong>1100</strong> monedas</p>
    </section>
    <table>
      <thead><tr><th>Semana</th><th>Mineral</th><th>Peso</th><th>Cobrado</th></tr></thead>
      <tbody>
        <tr><td>51</td><td>Hierro</td><td>12 carretadas</td><td>360 monedas</td></tr>
        <tr><td>51</td><td>Plata</td><td>3 sacos</td><td>540 monedas</td></tr>
        <tr><td>52</td><td>Cobre</td><td>8 carretadas</td><td>200 monedas</td></tr>
      </tbody>
    </table>
    <p class="aviso">Solo para Balin y los capataces.</p>`),
  'turnos.html': adminPage('Turnos · Administración', '/turnos.html', `    <h1>Turnos de la semana</h1>
    <table>
      <thead><tr><th>Galería</th><th>Mañana</th><th>Tarde</th></tr></thead>
      <tbody>
        <tr><td>1</td><td>Balin</td><td>Dori</td></tr>
        <tr><td>4</td><td>Dwalin</td><td>Nori</td></tr>
        <tr><td>7</td><td>Gloin</td><td>Oin</td></tr>
      </tbody>
    </table>`),
  'css/admin.css': PIT_ADMIN_CSS,
  'img/logo.svg': LOGO_SVG,
  'img/libro.svg': LEDGER_SVG,
};
