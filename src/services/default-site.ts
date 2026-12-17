/**
 * The page a new web server serves at / (/var/www/html/index.html): Ubuntu's Apache2 default page («Apache2 Ubuntu
 * Default Page: It works») made Netfix's: its logo top left (/icons/netfix-logo.webp: Apache's /icons/ alias,
 * /usr/share/apache2/icons, apache/defaults.ts), and the configuration documented in /usr/doc/apache2/README.md
 * (apache/readme.ts), linked at /doc/apache2/README.md (alias.conf, as /manual is). 0.119.1: titled «Apache2 Ubuntu Default Page». While it is unchanged it is read in Netfix's language (localized()).
 * Styled twice on purpose: its <style> for browsers that apply a page's CSS (FixIT's), in the colours of the app showing
 * it (--host-* custom properties the app may set, Netfix's palette otherwise), and the web-apache-* classes in
 * web-admin.css for Netfix's own browser, which drops page styles.
 */
import { getLocale, type Locale } from '../i18n/locale.ts';

const STYLE = `
body { margin: 0; padding: 3px; background: var(--host-bg, #e3eae7); font: 11pt Verdana, sans-serif; color: var(--host-ink, #17232a); }
.web-apache-main { max-width: 800px; margin: 3px auto; border: 2px solid var(--host-ink, #17232a); background: var(--host-card, #f8faf9); }
.web-apache-head { display: flex; align-items: center; gap: 40px; min-height: 99px; padding: 0 40px; background: var(--host-panel, #eef3f1); }
.web-apache-title { font-size: 180%; font-weight: bold; }
.web-apache-works, .web-apache-section { padding: 3px 6px; margin: 3px; text-align: center; font-weight: bold; font-size: 112%; color: var(--host-accent-ink, #ffffff); background: var(--host-accent, #1f6f8b); }
.web-apache-works { background: var(--host-alert, #cf3f2e); color: #ffffff; }
.web-apache-text { padding: 4px 8px; margin: 3px; }
.web-apache-text p { margin: 0 0 6px; }
.web-apache-text li { padding: 4px 8px 4px 0; }
.web-apache-text pre { margin: 8px 0; padding: 8px; border: 1px dotted var(--host-ink, #17232a); background: var(--host-panel, #eef3f1); font-style: italic; overflow: auto; }
.web-apache-text a { font-weight: bold; text-decoration: none; color: var(--host-ink, #17232a); background: var(--host-accent-soft, #d6e8ee); }
.web-apache-text a:hover { color: var(--host-accent-ink, #ffffff); background: var(--host-accent, #1f6f8b); }
`;

const LAYOUT = `<pre>/etc/apache2/
|-- apache2.conf
|       \`--  ports.conf
|-- mods-enabled
|       |-- *.load
|       \`-- *.conf
|-- conf-enabled
|       \`-- *.conf
|-- sites-enabled
|       \`-- *.conf</pre>`;

const TOOLS = '<code>a2enmod</code>, <code>a2dismod</code>, <code>a2ensite</code>, <code>a2dissite</code>, <code>a2enconf</code>, <code>a2disconf</code>';

type Key = 'title' | 'head' | 'works' | 'intro' | 'visitor' | 'overview' | 'config' | 'layout' | 'main' | 'ports' | 'enabled' | 'links' | 'binary' | 'roots' | 'rootsAccess' | 'rootsDefault' | 'bugs' | 'bugsTool' | 'bugsModules';

const TEXT: Readonly<Record<Locale, Readonly<Record<Key, string>>>> = {
  'en-GB': {
    title: 'Apache2 Ubuntu Default Page: It works', head: 'Apache2 Ubuntu Default Page', works: 'It works!',
    intro: `This is the default welcome page used to test the correct operation of the Apache2 server after installation
on Ubuntu systems. It is based on the equivalent page on Debian, from which the Ubuntu Apache packaging is derived. If you
can read this page, it means that the Apache HTTP server installed at this site is working properly. You should
<b>replace this file</b> (located at <code>/var/www/html/index.html</code>) before continuing to operate your HTTP server.`,
    visitor: `If you are a normal user of this web site and don't know what this page is about, this probably means that the
site is currently unavailable due to maintenance. If the problem persists, please contact the site's administrator.`,
    overview: 'Configuration Overview',
    config: `Ubuntu's Apache2 default configuration is different from the upstream default configuration, and split into
several files optimized for interaction with Ubuntu tools. The configuration system is <b>fully documented in
<a href="/doc/apache2/README.md">/usr/doc/apache2/README.md</a></b>. Refer to this for the full documentation. Documentation for the web server itself can be
found by accessing the <a href="/manual">manual</a> if the <code>apache2-doc</code> package was installed on this server.`,
    layout: 'The configuration layout for an Apache2 web server installation on Ubuntu systems is as follows:',
    main: '<code>apache2.conf</code> is the main configuration file. It puts the pieces together by including all remaining configuration files when starting up the web server.',
    ports: '<code>ports.conf</code> is always included from the main configuration file. It is used to determine the listening ports for incoming connections, and this file can be customized anytime.',
    enabled: 'Configuration files in the <code>mods-enabled/</code>, <code>conf-enabled/</code> and <code>sites-enabled/</code> directories contain particular configuration snippets which manage modules, global configuration fragments, or virtual host configurations, respectively.',
    links: `They are activated by symlinking available configuration files from their respective *-available/ counterparts.
These should be managed by using our helpers ${TOOLS}. See their respective man pages for detailed information.`,
    binary: `The binary is called apache2. Due to the use of environment variables, in the default configuration, apache2
needs to be started/stopped with <code>/etc/init.d/apache2</code> or <code>apache2ctl</code>. <b>Calling
<code>/usr/bin/apache2</code> directly will not work</b> with the default configuration.`,
    roots: 'Document Roots',
    rootsAccess: `By default, Ubuntu does not allow access through the web browser to <em>any</em> file apart of those
located in <code>/var/www</code>, public_html directories (when enabled) and <code>/usr/share</code> (for web
applications). If your site is using a web document root located elsewhere (such as in <code>/srv</code>) you may need to
whitelist your document root directory in <code>/etc/apache2/apache2.conf</code>.`,
    rootsDefault: `The default Ubuntu document root is <code>/var/www/html</code>. You can make your own virtual hosts under
/var/www. This is different to previous releases which provides better security out of the box.`,
    bugs: 'Reporting Problems',
    bugsTool: `Please use the <code>ubuntu-bug</code> tool to report bugs in the Apache2 package with Ubuntu. However,
check existing bug reports before reporting a new bug.`,
    bugsModules: 'Please report bugs specific to modules (such as PHP and others) to respective packages, not to the web server itself.',
  },
  'es-ES': {
    title: 'Página por defecto de Apache2 Ubuntu: funciona', head: 'Página por defecto de Apache2 Ubuntu', works: '¡Funciona!',
    intro: `Esta es la página de bienvenida por defecto con la que se comprueba que el servidor Apache2 funciona bien tras
instalarlo en sistemas Ubuntu. Se basa en la página equivalente de Debian, de la que deriva el paquete de Apache de Ubuntu.
Si puedes leer esta página, el servidor HTTP Apache instalado en este sitio funciona correctamente. Deberías
<b>sustituir este archivo</b> (está en <code>/var/www/html/index.html</code>) antes de seguir usando tu servidor HTTP.`,
    visitor: `Si eres un usuario normal de este sitio web y no sabes de qué va esta página, probablemente el sitio no esté
disponible por mantenimiento. Si el problema persiste, ponte en contacto con el administrador del sitio.`,
    overview: 'Resumen de la configuración',
    config: `La configuración por defecto de Apache2 en Ubuntu es distinta de la original y está repartida en varios
archivos pensados para manejarse con las herramientas de Ubuntu. El sistema de configuración está <b>documentado por
completo en <a href="/doc/apache2/README.md">/usr/doc/apache2/README.md</a></b>: consúltalo para la documentación completa. La documentación del propio
servidor web está en el <a href="/manual">manual</a> si se ha instalado el paquete <code>apache2-doc</code> en este servidor.`,
    layout: 'La configuración de un servidor web Apache2 instalado en Ubuntu está organizada así:',
    main: '<code>apache2.conf</code> es el archivo de configuración principal. Reúne las piezas incluyendo todos los demás archivos de configuración al arrancar el servidor web.',
    ports: '<code>ports.conf</code> siempre se incluye desde el archivo principal. Decide en qué puertos se escuchan las conexiones entrantes, y se puede cambiar cuando se quiera.',
    enabled: 'Los archivos de las carpetas <code>mods-enabled/</code>, <code>conf-enabled/</code> y <code>sites-enabled/</code> contienen fragmentos de configuración que gestionan, respectivamente, los módulos, la configuración global o los hosts virtuales.',
    links: `Se activan con enlaces simbólicos a los archivos de configuración disponibles en sus carpetas *-available/
correspondientes, y se gestionan con nuestras herramientas ${TOOLS}. Consulta sus páginas de manual para más detalles.`,
    binary: `El programa se llama apache2. Como usa variables de entorno, con la configuración por defecto apache2 se arranca
y se para con <code>/etc/init.d/apache2</code> o <code>apache2ctl</code>. <b>Llamar directamente a
<code>/usr/bin/apache2</code> no funcionará</b> con la configuración por defecto.`,
    roots: 'Raíces de documentos',
    rootsAccess: `Por defecto, Ubuntu no deja acceder desde el navegador a <em>ningún</em> archivo salvo los de
<code>/var/www</code>, los directorios public_html (si están activados) y <code>/usr/share</code> (para aplicaciones web).
Si tu sitio usa una raíz de documentos en otro lugar (como <code>/srv</code>), puede que tengas que permitirla en
<code>/etc/apache2/apache2.conf</code>.`,
    rootsDefault: `La raíz de documentos por defecto de Ubuntu es <code>/var/www/html</code>. Puedes crear tus propios hosts
virtuales dentro de /var/www. Es distinto de versiones anteriores y da más seguridad de serie.`,
    bugs: 'Informar de problemas',
    bugsTool: `Usa la herramienta <code>ubuntu-bug</code> para informar de fallos del paquete Apache2 de Ubuntu. Antes, mira si
ya hay un informe del mismo fallo.`,
    bugsModules: 'Informa de los fallos propios de un módulo (como PHP y otros) en su paquete, no en el del servidor web.',
  },
};

/** The default page in `locale`. */
export function defaultIndex(locale: Locale): string {
  const x = TEXT[locale];
  const text = (...lines: string[]): string => `<div class="web-apache-text">\n${lines.join('\n')}\n</div>`;
  const section = (title: string): string => `<div class="web-apache-section">${title}</div>`;
  return `<!DOCTYPE html>
<html lang="${locale.slice(0, 2)}">
<head>
<meta charset="utf-8">
<title>${x.title}</title>
<style>${STYLE}</style>
</head>
<body class="web-apache">
<div class="web-apache-main">
<div class="web-apache-head">
<img class="web-apache-logo" src="/icons/netfix-logo.webp" alt="Netfix Logo" width="185" height="50">
<span class="web-apache-title">${x.head}</span>
</div>
<div class="web-apache-works">${x.works}</div>
${text(`<p>${x.intro}</p>`, `<p>${x.visitor}</p>`)}
${section(x.overview)}
${text(`<p>${x.config}</p>`, `<p>${x.layout}</p>`, LAYOUT, `<ul>\n${[x.main, x.ports, x.enabled, x.links, x.binary].map((li) => `<li>${li}</li>`).join('\n')}\n</ul>`)}
${section(x.roots)}
${text(`<p>${x.rootsAccess}</p>`, `<p>${x.rootsDefault}</p>`)}
${section(x.bugs)}
${text(`<p>${x.bugsTool}</p>`, `<p>${x.bugsModules}</p>`)}
</div>
</body>
</html>`;
}

/** What a new server stores; it is read in Netfix's language anyway (localized()). */
export const DEFAULT_INDEX = defaultIndex('en-GB');

const fnv = (s: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
};
/** Earlier default pages saved with labs (FNV-1a and length): 0.118's English and Spanish, 0.116's Spanish one and the one of 0.5 to 0.115. */
const OLD_DEFAULTS: readonly (readonly [number, number])[] = [[0x185636d0, 5854], [0xd9dc01f0, 5739], [0xce5eeb7f, 4598], [0xb9ed1d74, 395]];

/** A file's content as it is read: an untouched default page (any language or version) comes in Netfix's language. */
export function localized(content: string): string {
  const isDefault = content === DEFAULT_INDEX || content === defaultIndex('es-ES')
    || OLD_DEFAULTS.some(([h, n]) => content.length === n && fnv(content) === h);
  return isDefault ? defaultIndex(getLocale()) : content;
}
