/**
 * 0.136.0: the wiki of the Compañía Minera Hondaroca (lab apache-wiki) and Thorin's personal page (lab apache-userdir),
 * HTML5 pages with their style sheets and pictures, as the foremen and Thorin left them. Plain data (labs-pit-pages.ts).
 */
import { ANVIL_SVG, LOGO_SVG, WIKI_ART } from './labs-pit-art.ts';
import { PIT_BASE_CSS, pitPage } from './labs-pit-pages.ts';

export const PIT_WIKI_CSS = `${PIT_BASE_CSS}header { background: #1f2a1f; border-bottom-color: var(--cobre); }
main { display: grid; grid-template-columns: 12em 1fr; gap: 2em; max-width: 60em; }
main > nav { border-right: 2px solid #cdbfa8; }
main > nav a { display: block; color: var(--roca); margin: .3em 0; }
@media (max-width: 40em) { main { grid-template-columns: 1fr; } main > nav { border: 0; } }
`;

const ARTICLES = [
  ['vetas.html', 'Vetas y filones', 'veta.svg', 'Roca cortada por una veta de mineral',
    'Una <strong>veta</strong> es una grieta de la roca rellena de mineral; un <strong>filón</strong>, una veta lo bastante gruesa para explotarla. Se sigue con el pico a favor de la inclinación y se marca en el plano de la galería con su ley: cuánto mineral lleva cada carretada.'],
  ['entibado.html', 'Entibado', 'entibado.svg', 'Marcos de madera que sostienen una galería',
    'El <strong>entibado</strong> son los marcos de madera (o de hierro, en las galerías nuevas) que sostienen techo y paredes. Ningún enano pasa de la última entiba sin que el capataz la haya revisado. Si cruje, se sale primero y se pregunta después.'],
  ['grisu.html', 'Grisú y ventilación', 'grisu.svg', 'Farol cerrado de minero',
    'El <strong>grisú</strong> es un gas que sale de la roca, no huele y arde con una chispa. Por eso en las galerías de plata solo se usa farol cerrado, y los ventiladores de fuelle no se paran nunca durante el turno.'],
  ['tasacion.html', 'Pesaje y tasación', 'tasacion.svg', 'Balanza de dos platos con mineral',
    'Todo lo que sale de la mina se pesa en la báscula de la galería 1, delante del comprador. La <strong>tasación</strong> fija la ley del mineral con una muestra fundida; el precio se apunta en el libro de cuentas.'],
  ['contratos.html', 'Contratos y gremios', 'contratos.svg', 'Contrato enrollado con el sello de la compañía',
    'La compañía trabaja por <strong>contrato</strong>: cada galería cedida a otro gremio tiene su plazo, su porcentaje y su capataz responsable. Los contratos se firman en la báscula, con dos testigos y el sello de la compañía.'],
] as const;

const SIDE = `    <nav aria-label="Artículos">
${ARTICLES.map(([href, title]) => `      <a href="/${href}">${title}</a>`).join('\n')}
    </nav>`;
const wiki = (title: string, current: string, article: string): string => pitPage({
  title, css: '/css/wiki.css', logo: '/img/logo.svg', site: 'Wiki de la mina',
  nav: [['/', 'Portada'], ['http://pit.dwf/', 'Compañía']], current, body: `${SIDE}\n    <article>\n${article}\n    </article>`,
});

/** The wiki (lab apache-wiki): /home/admin/web-pit/wiki → /var/www/wiki. */
export const PIT_WIKI: Readonly<Record<string, string>> = {
  'index.html': wiki('Wiki de la mina', '/', `      <h1>Wiki de la mina</h1>
      <p>Lo que todo enano de Hondaroca tiene que saber antes de bajar a la galería, explicado por los capataces.</p>
      <ul>
${ARTICLES.map(([href, title]) => `        <li><a href="/${href}">${title}</a></li>`).join('\n')}
      </ul>`),
  ...Object.fromEntries(ARTICLES.map(([href, title, picture, alt, text]) => [href, wiki(`${title} · Wiki de la mina`, `/${href}`, `      <h1>${title}</h1>
      <figure>
        <img src="/img/${picture}" alt="${alt}" width="240" height="140">
      </figure>
      <p>${text}</p>`)])),
  'css/wiki.css': PIT_WIKI_CSS,
  'img/logo.svg': LOGO_SVG,
  ...Object.fromEntries(Object.entries(WIKI_ART).map(([name, art]) => [`img/${name}`, art])),
};

export const THORIN_CSS = `${PIT_BASE_CSS}header { background: #3a1f14; border-bottom-color: var(--cobre); }
.retrato { float: right; margin: 0 0 1em 1.5em; }
`;

/** Thorin's page (lab apache-userdir), in his draft folder /home/thorin/borrador: it has to end up in ~/public_html. */
export const THORIN_SITE: Readonly<Record<string, string>> = {
  'index.html': pitPage({
    title: 'Thorin · Maestro forjador', css: 'estilo.css', logo: 'img/logo.svg', site: 'Thorin, maestro forjador',
    nav: [['http://pit.dwf/', 'Compañía'], ['http://wiki.pit.dwf/', 'Wiki']], body: `    <h1>Thorin, maestro forjador de Hondaroca</h1>
    <img class="retrato" src="img/yunque.svg" alt="Yunque y martillo de la forja de Thorin" width="240" height="160">
    <p>Nací en la galería 4, entre el ruido de los fuelles. Aprendí a forjar con mi abuelo y hoy llevo el taller de la compañía:
    picos, entibas de hierro y alguna corona por encargo.</p>
    <h2>Encargos</h2>
    <p class="aviso">Los martes y los jueves, en el taller junto a la báscula.</p>`,
  }),
  'estilo.css': THORIN_CSS,
  'img/logo.svg': LOGO_SVG,
  'img/yunque.svg': ANVIL_SVG,
};
