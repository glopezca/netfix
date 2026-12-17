/**
 * The page a new web server serves at / (/var/www/html/index.html), after the default page of Apache2 on Debian and
 * Ubuntu: the logo and title bar, «It works!», the layout of /etc/apache2, the document roots and how to report
 * problems, plus how to browse it from Netfix. The logo is /icons/netfix-logo.webp (Apache's /icons/ alias,
 * /usr/share/apache2/icons, apache/defaults.ts). Styled twice on purpose: its <style> for browsers that apply a page's
 * CSS (FixIT's), and the web-apache-* classes in web-admin.css for Netfix's own, which drops page styles.
 */

const STYLE = `
body { margin: 0; }
.web-apache { font: 14px/1.5 Arial, Helvetica, sans-serif; color: #000; background: #e7e7e7; padding: 12px; min-height: 100vh; box-sizing: border-box; }
.web-apache-main { max-width: 820px; margin: 0 auto; background: #fff; border: 1px solid #b5b5b5; }
.web-apache-head { display: flex; align-items: center; gap: 18px; padding: 14px 18px; border-bottom: 1px solid #b5b5b5; }
.web-apache-title { font-size: 22px; font-weight: bold; color: #333; }
.web-apache-works { background: #d11d1d; color: #fff; text-align: center; font-size: 22px; font-weight: bold; padding: 8px; margin: 12px 18px; }
.web-apache-section { padding: 0 18px 6px; }
.web-apache-section h2 { font-size: 15px; background: #d4d4d4; color: #000; padding: 4px 8px; margin: 14px 0 8px; }
.web-apache-section pre { background: #f4f4f4; border: 1px solid #ddd; padding: 8px 12px; font-size: 13px; overflow: auto; }
.web-apache-foot { border-top: 1px solid #b5b5b5; padding: 8px 18px; font-size: 12px; color: #555; text-align: center; }
`;

export const DEFAULT_INDEX = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>Apache2 Ubuntu Default Page: It works</title>
<style>${STYLE}</style>
</head>
<body>
<div class="web-apache">
<div class="web-apache-main">
<div class="web-apache-head">
<img class="web-apache-logo" src="/icons/netfix-logo.webp" alt="Netfix" width="185" height="50">
<span class="web-apache-title">Página por defecto de Apache2</span>
</div>
<div class="web-apache-works">¡Funciona!</div>
<div class="web-apache-section">
<p><strong>Servidor web de Netfix.</strong> Ésta es la página de bienvenida por defecto con la que se comprueba que Apache2
funciona tras instalarlo en un servidor Ubuntu. Es el archivo <code>/var/www/html/index.html</code>: si puedes leerla,
el servidor HTTP Apache de esta máquina funciona. Sustitúyela por tu sitio antes de seguir.</p>
<p>Si eres un visitante normal y no sabes de qué va esta página, probablemente el sitio no esté disponible por
mantenimiento. Si el problema sigue, avisa al administrador del sitio.</p>
<h2>Resumen de la configuración</h2>
<p>La configuración de Apache2 en Ubuntu está repartida en varios archivos, pensados para la gestión con herramientas de
Ubuntu, y se documenta en <code>/usr/share/doc/apache2/README.Debian.gz</code>. En este servidor está así:</p>
<pre>/etc/apache2/
|-- apache2.conf
|       \`--  ports.conf
|-- mods-enabled
|       |-- *.load
|       \`-- *.conf
|-- conf-enabled
|       \`-- *.conf
|-- sites-enabled
|       \`-- *.conf</pre>
<ul>
<li><code>apache2.conf</code> es el archivo principal: reúne los demás al arrancar el servidor.</li>
<li><code>ports.conf</code> decide en qué puertos escucha (<code>Listen 80</code>); se puede cambiar cuando se quiera.</li>
<li>Los de <code>mods-enabled/</code>, <code>conf-enabled/</code> y <code>sites-enabled/</code> son enlaces a los de
sus carpetas <code>*-available/</code>. Se activan y desactivan con <code>a2enmod</code>, <code>a2dismod</code>,
<code>a2ensite</code>, <code>a2dissite</code>, <code>a2enconf</code> y <code>a2disconf</code>.</li>
<li>Comprueba la configuración con <code>apache2ctl configtest</code> y aplícala con
<code>sudo systemctl reload apache2</code>; sus registros están en <code>/var/log/apache2/</code>.</li>
</ul>
<h2>Raíces de documentos</h2>
<p>Por defecto Ubuntu solo sirve archivos de <code>/var/www</code>, de los directorios <code>public_html</code> de los
usuarios (con <code>a2enmod userdir</code>) y de <code>/usr/share</code> para las aplicaciones web. Para servir otra
carpeta, dale permiso en <code>/etc/apache2/apache2.conf</code> (una sección <code>&lt;Directory&gt;</code>).</p>
<p>La raíz por defecto es <code>/var/www/html</code>: escribe en ella como root (<code>sudo</code>), crea subcarpetas con
<code>sudo mkdir</code>, o sube archivos desde Servicios → HTTP.</p>
<h2>Navegar por este servidor</h2>
<ul>
<li>Desde un PC de la red: su <strong>Navegador</strong> (Escritorio), con la IP o el nombre DNS del servidor
(<code>http://10.0.0.2/</code>).</li>
<li>Desde un terminal: <code>curl http://IP/</code> muestra la página; <code>curl -I</code>, sus cabeceras;
<code>wget http://IP/</code> la descarga.</li>
<li>Las páginas, hojas de estilo e imágenes que pongas aquí se ven en el navegador; <a href="ayuda.html">más ayuda</a>.</li>
</ul>
<h2>Informar de problemas</h2>
<p>Usa la orden <code>ubuntu-bug apache2</code> para informar de un fallo del paquete Apache2 en Ubuntu. Antes, busca si
ya existe uno parecido en Launchpad.</p>
</div>
<div class="web-apache-foot">Servido por un servidor simulado de Netfix</div>
</div>
</div>
</body>
</html>`;
