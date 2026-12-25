/**
 * 0.136.0: the pictures of the Compañía Minera Hondaroca's websites (labs-pit.ts), as SVG files: text, so they live in
 * the simulated disk like any page, and Apache serves them as image/svg+xml. Flat drawings in the mine's palette
 * (rock, vein gold, coal, lime, copper), each with its own <title> for screen readers.
 */
const svg = (title: string, w: number, h: number, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img">
<title>${title}</title>
${body}
</svg>
`;

/** The company's emblem: a mountain with a vein and crossed picks. */
export const LOGO_SVG = svg('Emblema de la Compañía Minera Hondaroca', 96, 96, `<circle cx="48" cy="48" r="46" fill="#171412" stroke="#c8962e" stroke-width="4"/>
<path d="M14 72 L40 30 L52 48 L62 36 L84 72 Z" fill="#6b5f52"/>
<path d="M40 30 L46 40 L42 52 L50 62" fill="none" stroke="#c8962e" stroke-width="4" stroke-linecap="round"/>
<path d="M24 22 L72 70 M72 22 L24 70" stroke="#efe6d6" stroke-width="4" stroke-linecap="round"/>
<path d="M18 26 Q24 14 34 18 M78 26 Q72 14 62 18" fill="none" stroke="#efe6d6" stroke-width="5" stroke-linecap="round"/>`);

/** A cross-section of the mountain: three galleries at their depths, the vein crossing them. */
export const GALLERIES_SVG = svg('Corte de la montaña con las galerías 1, 4 y 7', 480, 240, `<rect width="480" height="240" fill="#efe6d6"/>
<path d="M0 240 L0 120 L120 40 L210 90 L300 20 L480 140 L480 240 Z" fill="#6b5f52"/>
<path d="M150 70 L200 130 L230 170 L300 230" fill="none" stroke="#c8962e" stroke-width="6"/>
<g fill="#171412"><rect x="60" y="120" width="180" height="16"/><rect x="140" y="160" width="200" height="16"/><rect x="200" y="200" width="180" height="16"/></g>
<g font-family="Georgia, serif" font-size="14" fill="#efe6d6"><text x="66" y="133">Galería 1</text><text x="146" y="173">Galería 4</text><text x="206" y="213">Galería 7</text></g>
<rect x="56" y="104" width="10" height="32" fill="#b4693a"/><rect x="232" y="104" width="10" height="32" fill="#b4693a"/>`);

/** A pick and a mine cart full of ore. */
export const CART_SVG = svg('Vagoneta llena de mineral junto a un pico', 240, 160, `<rect width="240" height="160" fill="#efe6d6"/>
<path d="M40 70 L200 70 L184 120 L56 120 Z" fill="#b4693a" stroke="#171412" stroke-width="4"/>
<g fill="#6b5f52"><circle cx="80" cy="66" r="16"/><circle cx="112" cy="60" r="18"/><circle cx="146" cy="64" r="16"/><circle cx="174" cy="68" r="12"/></g>
<g fill="#c8962e"><circle cx="106" cy="54" r="5"/><circle cx="150" cy="60" r="4"/></g>
<g fill="#171412"><circle cx="80" cy="130" r="12"/><circle cx="160" cy="130" r="12"/></g>
<path d="M20 146 L220 146" stroke="#171412" stroke-width="4"/>`);

/** For the error pages: a gallery blocked by fallen rock. */
export const CAVE_IN_SVG = svg('Galería cortada por un derrumbe', 320, 180, `<rect width="320" height="180" fill="#171412"/>
<path d="M20 180 L20 50 Q160 -10 300 50 L300 180 Z" fill="#2b2622"/>
<rect x="40" y="56" width="14" height="124" fill="#b4693a"/><rect x="266" y="56" width="14" height="124" fill="#b4693a"/>
<g fill="#6b5f52"><circle cx="120" cy="160" r="30"/><circle cx="170" cy="150" r="36"/><circle cx="214" cy="164" r="24"/><circle cx="150" cy="118" r="20"/></g>
<path d="M140 40 L150 60 L136 70" fill="none" stroke="#c8962e" stroke-width="4"/>`);

/** For the 401 and 403 pages: a locked gate in the rock. */
export const GATE_SVG = svg('Reja cerrada con candado en la entrada de una galería', 320, 180, `<rect width="320" height="180" fill="#171412"/>
<path d="M60 180 L60 60 Q160 0 260 60 L260 180 Z" fill="#2b2622"/>
<g stroke="#6b5f52" stroke-width="8"><path d="M90 50 V180 M130 34 V180 M170 30 V180 M210 38 V180 M240 58 V180"/><path d="M70 110 H250"/></g>
<rect x="146" y="112" width="40" height="34" rx="6" fill="#c8962e"/><path d="M154 112 V100 a12 12 0 0 1 24 0 V112" fill="none" stroke="#c8962e" stroke-width="6"/>`);

/** For the administration site: the ledger, with the scales. */
export const LEDGER_SVG = svg('Libro de cuentas abierto junto a una balanza', 240, 140, `<rect width="240" height="140" fill="#efe6d6"/>
<path d="M20 30 L116 40 L116 124 L20 114 Z" fill="#fff8e8" stroke="#2b2622" stroke-width="3"/><path d="M124 40 L220 30 L220 114 L124 124 Z" fill="#fff8e8" stroke="#2b2622" stroke-width="3"/>
<g stroke="#6b5f52" stroke-width="2"><path d="M32 54 L104 60 M32 70 L104 76 M32 86 L104 92 M136 60 L208 54 M136 76 L208 70 M136 92 L208 86"/></g>
<path d="M120 20 V40" stroke="#c8962e" stroke-width="4"/><circle cx="120" cy="18" r="6" fill="#c8962e"/>`);

/** The wiki's pictures, one per concept. */
export const WIKI_ART: Readonly<Record<string, string>> = {
  'veta.svg': svg('Roca cortada por una veta de mineral', 240, 140, `<rect width="240" height="140" fill="#6b5f52"/>
<path d="M0 100 C60 80 90 110 140 70 S220 40 240 30 L240 46 C210 56 170 90 140 88 S60 104 0 118 Z" fill="#c8962e"/>
<g fill="#2b2622"><circle cx="40" cy="40" r="8"/><circle cx="180" cy="110" r="10"/><circle cx="110" cy="30" r="6"/></g>`),
  'entibado.svg': svg('Marcos de madera que sostienen una galería', 240, 140, `<rect width="240" height="140" fill="#171412"/>
<g fill="#b4693a"><rect x="30" y="20" width="16" height="120"/><rect x="194" y="20" width="16" height="120"/><rect x="20" y="14" width="200" height="16"/>
<rect x="90" y="40" width="10" height="100" opacity=".7"/><rect x="140" y="40" width="10" height="100" opacity=".7"/><rect x="84" y="36" width="72" height="10" opacity=".7"/></g>`),
  'grisu.svg': svg('Farol cerrado de minero', 140, 160, `<rect width="140" height="160" fill="#171412"/>
<path d="M50 30 H90 L98 120 H42 Z" fill="#2b2622" stroke="#c8962e" stroke-width="4"/><path d="M70 60 C60 80 64 96 70 104 C78 96 82 80 70 60 Z" fill="#f2b84b"/>
<path d="M56 16 Q70 0 84 16" fill="none" stroke="#c8962e" stroke-width="4"/><rect x="36" y="120" width="68" height="14" fill="#c8962e"/>`),
  'tasacion.svg': svg('Balanza de dos platos con mineral', 200, 140, `<rect width="200" height="140" fill="#efe6d6"/>
<path d="M100 20 V120 M60 130 H140" stroke="#2b2622" stroke-width="6"/><path d="M30 40 H170" stroke="#2b2622" stroke-width="4"/>
<path d="M30 40 L14 80 H46 Z M170 40 L154 80 H186 Z" fill="none" stroke="#2b2622" stroke-width="3"/>
<circle cx="30" cy="74" r="10" fill="#6b5f52"/><circle cx="170" cy="74" r="8" fill="#c8962e"/>`),
  'contratos.svg': svg('Contrato enrollado con el sello de la compañía', 200, 140, `<rect width="200" height="140" fill="#efe6d6"/>
<rect x="40" y="24" width="120" height="92" fill="#fff8e8" stroke="#2b2622" stroke-width="3"/>
<g stroke="#6b5f52" stroke-width="2"><path d="M56 44 H144 M56 58 H144 M56 72 H120"/></g><circle cx="132" cy="96" r="14" fill="#b4693a"/>`),
};

/** Thorin's page: the anvil and hammer of his forge. */
export const ANVIL_SVG = svg('Yunque y martillo de la forja de Thorin', 240, 160, `<rect width="240" height="160" fill="#171412"/>
<path d="M40 70 H180 Q200 70 210 60 L214 84 Q190 92 170 92 L150 92 L160 120 H80 L90 92 H60 Z" fill="#6b5f52"/>
<rect x="70" y="120" width="100" height="16" fill="#2b2622"/>
<path d="M120 20 L150 50" stroke="#b4693a" stroke-width="8" stroke-linecap="round"/><rect x="104" y="12" width="30" height="18" transform="rotate(45 119 21)" fill="#c8962e"/>
<g fill="#f2b84b"><circle cx="100" cy="60" r="3"/><circle cx="90" cy="50" r="2"/><circle cx="112" cy="48" r="2"/></g>`);
