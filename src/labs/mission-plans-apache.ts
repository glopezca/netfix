/**
 * 0.135.0: the missions of the Apache chapter (net/labs-pit.ts), as plain data like mission-plans.ts. Each lab starts
 * where the one before ends, so each rubric checks only its own stage. The texts are mission.<id>.* in the catalogue.
 */
import type { Check } from '../classroom/checklist.ts';
import type { MissionPlan } from './mission-plans.ts';

const SRV_IP = '192.168.70.10';
const file = (path: string, contains: string): Check => ({ type: 'file', device: 'SRV', path, contains });
const get = (from: string, url: string, contains: string, status?: number): Check =>
  ({ type: 'http', from, url, contains, ...(status !== undefined ? { status } : {}) });
/** Balin's request with his password (Basic authentication): a wrong password in .htpasswd-pit fails it. */
const asBalin: Check = { type: 'http', from: 'PC1', url: 'http://pit.dwf:8080/', user: 'balin', password: 'pico-y-pala', contains: 'Libro de cuentas' };
const DOCS = ['srv-apache', 'srv-http'];

/** apache-sitio: the designer's pages in /var/www/pit, a site of its own for pit.dwf and www, the default site off. */
const site: MissionPlan = {
  id: 'apache-sitio',
  tasks: 3,
  docs: DOCS,
  items: [
    { id: 'root', task: 1, check: file('/var/www/pit/index.html', 'Compañía Minera Hondaroca') },
    { id: 'site', task: 2, check: file('/etc/apache2/sites-enabled/pit.conf', 'ServerName pit.dwf') },
    { id: 'browser', task: 2, weight: 2, check: get('PC1', 'http://pit.dwf/', 'Compañía Minera Hondaroca') },
    { id: 'www', task: 3, check: get('PC0', 'http://www.pit.dwf/galerias.html', 'Galería 4') },
    { id: 'css', task: 3, check: get('PC1', 'http://pit.dwf/css/pit.css', '--veta') },
    { id: 'img', task: 3, check: get('PC1', 'http://pit.dwf/img/galerias.svg', 'Galería 4') },
    { id: 'default', task: 3, check: get('PC1', `http://${SRV_IP}/`, 'Compañía Minera Hondaroca') },
  ],
};

/** apache-errores: /var/www/error with the site's CSS, an Alias in conf-available enabled with a2enconf, ErrorDocument
 * 404/403/401 for every site of the server (the later labs' sites fall back to them too). */
const errors: MissionPlan = {
  id: 'apache-errores',
  tasks: 3,
  docs: DOCS,
  items: [
    { id: 'pages', task: 1, check: file('/var/www/error/404.html', 'Derrumbe') },
    { id: 'css', task: 1, check: file('/var/www/error/pit.css', '--veta') },
    { id: 'conf', task: 2, check: file('/etc/apache2/conf-enabled/errores-pit.conf', '/var/www/error') },
    { id: 'alias', task: 2, check: get('PC1', 'http://pit.dwf/error/pit.css', '--veta') },
    { id: 'e404', task: 3, weight: 2, check: get('PC1', 'http://pit.dwf/no-existe.html', 'Derrumbe', 404) },
    { id: 'e403', task: 3, weight: 2, check: get('PC0', 'http://pit.dwf/reservas.txt', 'Paso cerrado', 403) },
    { id: 'e401', task: 3, check: file('/etc/apache2/conf-enabled/errores-pit.conf', '/error/401.html') },
  ],
};

/** apache-admin: Listen 8080 and a VirtualHost on it, Basic authentication with htpasswd, Balin in with his password. */
const admin: MissionPlan = {
  id: 'apache-admin',
  tasks: 3,
  docs: DOCS,
  items: [
    { id: 'port', task: 1, check: { type: 'tcp', from: 'PC1', to: SRV_IP, port: 8080, expect: 'success' } },
    { id: 'vhost', task: 1, check: file('/etc/apache2/sites-enabled/admin-pit.conf', ':8080>') },
    { id: 'locked', task: 2, weight: 2, check: get('PC1', 'http://pit.dwf:8080/', 'Acceso restringido', 401) },
    { id: 'htpasswd', task: 2, check: file('/etc/apache2/.htpasswd-pit', 'balin:') },
    { id: 'login', task: 3, weight: 2, check: asBalin },
    { id: 'main', task: 3, check: get('PC0', 'http://pit.dwf/', 'Compañía Minera Hondaroca') },
  ],
};

/** apache-wiki: the name in the DNS, a name-based VirtualHost with its own logs, the main site untouched. */
const wiki: MissionPlan = {
  id: 'apache-wiki',
  tasks: 3,
  docs: [...DOCS, 'srv-dns'],
  items: [
    { id: 'dns', task: 1, weight: 2, check: { type: 'dns', from: 'PC1', name: 'wiki.pit.dwf', ip: SRV_IP } },
    { id: 'wiki', task: 2, weight: 2, check: get('PC1', 'http://wiki.pit.dwf/', 'Wiki de la mina') },
    { id: 'page', task: 2, check: get('PC0', 'http://wiki.pit.dwf/grisu.html', 'farol cerrado') },
    { id: 'e404', task: 2, check: get('PC1', 'http://wiki.pit.dwf/no-existe.html', 'Derrumbe', 404) },
    { id: 'main', task: 2, check: get('PC1', 'http://pit.dwf/', 'Compañía Minera Hondaroca') },
    { id: 'logs', task: 3, check: file('/var/log/apache2/wiki-access.log', 'GET / HTTP/1.1') },
  ],
};

/** apache-userdir: mod_userdir, Thorin's public_html and a home Apache can cross. */
const userdir: MissionPlan = {
  id: 'apache-userdir',
  tasks: 3,
  docs: [...DOCS, 'usuarios'],
  items: [
    { id: 'module', task: 1, check: file('/etc/apache2/mods-enabled/userdir.load', 'userdir_module') },
    { id: 'page', task: 2, check: file('/home/thorin/public_html/index.html', 'Thorin') },
    { id: 'public', task: 3, weight: 2, check: get('PC1', 'http://pit.dwf/~thorin/', 'maestro forjador') },
    { id: 'img', task: 3, check: get('PC1', 'http://pit.dwf/~thorin/img/yunque.svg', 'Yunque') },
  ],
};

/** The chapter's missions, in the order of its labs. */
export const APACHE_PLANS: readonly MissionPlan[] = [site, errors, admin, wiki, userdir];
