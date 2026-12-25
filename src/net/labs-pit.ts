/**
 * 0.135.0: the Apache chapter. The Compañía Minera Hondaroca (the mountain dwarves) puts its business on the web, one lab
 * per technology on the same network: the main site (apache-sitio), the error pages under an Alias (apache-errores), an
 * administration site on port 8080 with htpasswd (apache-admin), the wiki on its own name (apache-wiki) and Thorin's
 * public_html (apache-userdir). Each lab starts where the one before ends: lab k is the base plus the first k-1 stages,
 * and its mission's solution is stage k (labs/missions.ts). The pages are in labs-pit-pages.ts and labs-pit-wiki.ts; every
 * site falls back to the error pages of /error (ErrorDocument 404, 403 and 401 for the whole server, stage 2).
 */
import { LABS_ES } from '../i18n/es-ES/labs.ts';
import type { Example } from './examples.ts';
import { Topology } from './topology.ts';
import type { Pc } from '../devices/pc.ts';
import type { Server } from '../devices/server.ts';
import type { Switch } from '../devices/switch.ts';
import { Host, type HostOs } from '../devices/host.ts';
import { parseIp } from '../core/ip.ts';
import { fileCmd, rootScript } from './labs-linux.ts';
import { setAptInstalled } from '../shells/apt-install.ts';
import { createShell } from '../shells/factory.ts';
import { zonesFromLegacy } from '../services/dns-zones.ts';
import type { DnsRecord } from '../services/config.ts';
import { PIT_ADMIN, PIT_ERRORS, PIT_SITE } from './labs-pit-pages.ts';
import { PIT_WIKI, THORIN_SITE } from './labs-pit-wiki.ts';

const ip = (x: string): number => parseIp(x) ?? 0;
export const PIT_IP = { srv: '192.168.70.10', pc0: '192.168.70.20', pc1: '192.168.70.21' } as const;
export const PIT_ZONE = 'pit.dwf';
/** Balin's account for the administration site (apache-admin). */
export const PIT_ADMIN_USER = { name: 'balin', password: 'pico-y-pala' } as const;
const DESIGN = '/home/admin/web-pit';
const BASE_RECORDS: readonly DnsRecord[] = [
  { name: '@', type: 'A', value: PIT_IP.srv, ttl: 3600 },
  { name: 'ns', type: 'A', value: PIT_IP.srv, ttl: 3600 },
  { name: 'www', type: 'CNAME', value: `${PIT_ZONE}.`, ttl: 3600 },
];


/** The files of a folder of pages, written under `dir` by root and handed to `owner`. */
function writePages(dir: string, pages: Readonly<Record<string, string>>, owner: string): string {
  const dirs = new Set(Object.keys(pages).map((f) => f.includes('/') ? `${dir}/${f.slice(0, f.lastIndexOf('/'))}` : dir));
  return [`mkdir -p ${[...dirs].join(' ')}`, ...Object.entries(pages).map(([f, text]) => fileCmd(`${dir}/${f}`, text)), `chown -R ${owner}:${owner} ${dir}`].join('\n');
}

/** What the designer left in admin's home, a file the old administrator left in the site's folder, and Thorin's draft. */
const BASE = [
  writePages(`${DESIGN}/sitio`, PIT_SITE, 'admin'),
  writePages(`${DESIGN}/error`, PIT_ERRORS, 'admin'),
  writePages(`${DESIGN}/admin`, PIT_ADMIN, 'admin'),
  writePages(`${DESIGN}/wiki`, PIT_WIKI, 'admin'),
  writePages('/home/thorin/borrador', THORIN_SITE, 'thorin'),
].join('\n');

const SITE_CONF = `<VirtualHost *:80>
    ServerName pit.dwf
    ServerAlias www.pit.dwf
    ServerAdmin balin@pit.dwf
    DocumentRoot /var/www/pit
</VirtualHost>`;

const ERRORS_CONF = `Alias /error /var/www/error
<Directory /var/www/error>
    Require all granted
</Directory>
ErrorDocument 404 /error/404.html
ErrorDocument 403 /error/403.html
ErrorDocument 401 /error/401.html`;

const ADMIN_CONF = `<VirtualHost *:8080>
    ServerName pit.dwf
    DocumentRoot /var/www/admin
    <Directory /var/www/admin>
        AuthType Basic
        AuthName "Administracion de la mina"
        AuthUserFile /etc/apache2/.htpasswd-pit
        Require valid-user
    </Directory>
</VirtualHost>`;

const WIKI_CONF = `<VirtualHost *:80>
    ServerName wiki.pit.dwf
    DocumentRoot /var/www/wiki
    ErrorLog \${APACHE_LOG_DIR}/wiki-error.log
    CustomLog \${APACHE_LOG_DIR}/wiki-access.log combined
</VirtualHost>`;

/** One step of the chapter: what root does on SRV, and what the clients do after it. */
interface Stage {
  readonly root: string;
  readonly after?: (t: Topology) => void;
}

function pcShell(t: Topology, label: string): ReturnType<typeof createShell> {
  const pc = t.byLabel(label);
  if (!(pc instanceof Host)) throw new Error(`pit: ${label} is not a host`);
  return createShell(pc, 'linux');
}

function addWikiRecord(t: Topology): void {
  const srv = t.byLabel('SRV') as Server;
  srv.setServices({ ...srv.services, dns: { ...srv.services.dns, enabled: true, zones: zonesFromLegacy(PIT_ZONE, [...BASE_RECORDS, { name: 'wiki', type: 'CNAME', value: `${PIT_ZONE}.`, ttl: 3600 }]) } });
  t.settle();
}

/** The five stages, in the order of the labs: stage k finishes lab k (index k-1). */
export const PIT_STAGES: readonly Stage[] = [
  { root: `cp -r ${DESIGN}/sitio /var/www/pit && chown -R root:root /var/www/pit
${fileCmd('/etc/apache2/sites-available/pit.conf', SITE_CONF)}
a2ensite pit
a2dissite 000-default
systemctl reload apache2` },
  { root: `cp -r ${DESIGN}/error /var/www/error && cp /var/www/pit/css/pit.css /var/www/error/pit.css && chown -R root:root /var/www/error
${fileCmd('/etc/apache2/conf-available/errores-pit.conf', ERRORS_CONF)}
a2enconf errores-pit
systemctl reload apache2` },
  { root: `cp -r ${DESIGN}/admin /var/www/admin && chown -R root:root /var/www/admin
echo 'Listen 8080' >> /etc/apache2/ports.conf
${fileCmd('/etc/apache2/sites-available/admin-pit.conf', ADMIN_CONF)}
htpasswd -cb /etc/apache2/.htpasswd-pit ${PIT_ADMIN_USER.name} ${PIT_ADMIN_USER.password}
a2ensite admin-pit
systemctl reload apache2`,
  after: (t) => { pcShell(t, 'PC1').run(`curl -s -u ${PIT_ADMIN_USER.name}:${PIT_ADMIN_USER.password} http://pit.dwf:8080/ >/dev/null`); } },
  { root: `cp -r ${DESIGN}/wiki /var/www/wiki && chown -R root:root /var/www/wiki
${fileCmd('/etc/apache2/sites-available/wiki-pit.conf', WIKI_CONF)}
a2ensite wiki-pit
systemctl reload apache2`,
  after: (t) => { addWikiRecord(t); pcShell(t, 'PC1').run('curl -s http://wiki.pit.dwf/ >/dev/null'); } },
  { root: `a2enmod userdir
systemctl restart apache2
cp -r /home/thorin/borrador /home/thorin/public_html
chown -R thorin:thorin /home/thorin/public_html
chmod 711 /home/thorin` },
];

/** What the next lab finds after stage k besides its solution: the old administrator's reservas.txt, root's only. */
const LEFT_AFTER: Readonly<Record<number, string>> = {
  1: "printf 'Reservas de plata: 40 sacos\\n' > /var/www/pit/reservas.txt && chmod 600 /var/www/pit/reservas.txt",
};

/** Runs stage `k` (1-based) of the chapter on the lab. */
export function runPitStage(t: Topology, k: number): void {
  const stage = PIT_STAGES[k - 1];
  if (!stage) throw new Error(`pit: no stage ${k}`);
  rootScript(t.byLabel('SRV') as Server, stage.root);
  stage.after?.(t);
}

function link(t: Topology, a: string, ap: string, b: string, bp: string): void {
  t.connect({ device: a, port: ap }, { device: b, port: bp });
}

function pcAt(t: Topology, x: number, label: string, sw: Switch, port: string, addr: string, os: HostOs): Pc {
  const pc = t.add('pc', x, 580, { label }).device as Pc;
  link(t, pc.id, 'FastEthernet0', sw.id, port);
  pc.os = os;
  pc.setStatic({ ip: ip(addr), prefix: 24, dns: ip(PIT_IP.srv) });
  pc.browserUrl = 'http://pit.dwf/';
  return pc;
}

/** The network of the chapter with the first `done` stages already applied. */
function buildPit(done: number): Topology {
  const t = new Topology();
  const sw = t.add('switch', 460, 400, { label: 'Switch0' }).device as Switch;
  const srv = t.add('server', 760, 400, { label: 'SRV' }).device as Server;
  link(t, srv.id, 'FastEthernet0', sw.id, 'FastEthernet0/24');
  srv.setStatic({ ip: ip(PIT_IP.srv), prefix: 24, dns: ip('127.0.0.1') });
  srv.setServices({
    ...srv.services,
    dhcp: { ...srv.services.dhcp, enabled: false },
    dns: { ...srv.services.dns, enabled: true, zones: zonesFromLegacy(PIT_ZONE, BASE_RECORDS) },
    ssh: { enabled: true, users: [{ name: 'admin', password: 'netfix' }, { name: 'thorin', password: 'yunque' }] },
  });
  pcAt(t, 220, 'PC0', sw, 'FastEthernet0/1', PIT_IP.pc0, 'windows');
  pcAt(t, 460, 'PC1', sw, 'FastEthernet0/2', PIT_IP.pc1, 'linux');
  t.settle();
  // As the Settings box does: no archive needed.
  setAptInstalled(srv, 'apache2', true);
  rootScript(srv, BASE);
  for (let k = 1; k <= done; k += 1) {
    runPitStage(t, k);
    const left = LEFT_AFTER[k];
    if (left) rootScript(srv, left);
  }
  return t;
}

/** The labs of the chapter, in order (ids apache-sitio … apache-userdir). */
export const PIT_LAB_IDS = ['apache-sitio', 'apache-errores', 'apache-admin', 'apache-wiki', 'apache-userdir'] as const;
type PitLabId = (typeof PIT_LAB_IDS)[number];

const lab = (id: PitLabId, done: number): Example => ({
  id,
  title: LABS_ES[`lab.${id}.title`],
  summary: LABS_ES[`lab.${id}.summary`],
  build: () => buildPit(done),
});

export const pitLabs: readonly Example[] = PIT_LAB_IDS.map((id, i) => lab(id, i));
