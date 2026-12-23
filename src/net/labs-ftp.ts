/**
 * 0.130.0: an FTP server for a department, three clients. SRV has vsftpd as Ubuntu installs it plus a line a previous
 * administrator left (pasv_enable=NO), and a public folder /srv/ftp/pub with the timetable. PC0 (Windows) has ftp.exe,
 * active mode only; PC1 (GNU/Linux) has the browser (ftp://, passive only) and the Files app. The mission: anonymous
 * read access seen in the browser, ana uploading from both PCs, passive ports for the firewall.
 */
import { LABS_ES } from '../i18n/es-ES/labs.ts';
import type { Example } from './examples.ts';
import { Topology } from './topology.ts';
import type { Pc } from '../devices/pc.ts';
import type { Server } from '../devices/server.ts';
import type { Switch } from '../devices/switch.ts';
import type { HostOs } from '../devices/host.ts';
import { parseIp } from '../core/ip.ts';
import { rootScript } from './labs-linux.ts';
import { setAptInstalled } from '../shells/apt-install.ts';

const ip = (x: string): number => parseIp(x) ?? 0;
export const FTP_LAB_IP = { srv: '172.20.0.10', pc0: '172.20.0.21', pc1: '172.20.0.22' } as const;
const GATEWAY = '172.20.0.1';

const SETUP = `mkdir -p /srv/ftp/pub
printf 'Lunes: Redes\\nMartes: Sistemas\\nMiercoles: Servicios\\n' > /srv/ftp/pub/horario.txt
echo 'pasv_enable=NO' >> /etc/vsftpd.conf
systemctl restart vsftpd`;

function link(t: Topology, a: string, ap: string, b: string, bp: string): void {
  t.connect({ device: a, port: ap }, { device: b, port: bp });
}

function pcAt(t: Topology, x: number, label: string, sw: Switch, port: string, addr: string, os: HostOs): Pc {
  const pc = t.add('pc', x, 580, { label }).device as Pc;
  link(t, pc.id, 'FastEthernet0', sw.id, port);
  pc.os = os;
  pc.setStatic({ ip: ip(addr), prefix: 24, gateway: ip(GATEWAY), dns: ip(FTP_LAB_IP.srv) });
  return pc;
}

export const ftpLab: Example = {
  id: 'ftp',
  title: LABS_ES['lab.ftp.title'],
  summary: LABS_ES['lab.ftp.summary'],
  build: () => {
    const t = new Topology();
    const sw = t.add('switch', 460, 400, { label: 'Switch0' }).device as Switch;
    const srv = t.add('server', 760, 400, { label: 'SRV' }).device as Server;
    link(t, srv.id, 'FastEthernet0', sw.id, 'FastEthernet0/24');
    srv.setStatic({ ip: ip(FTP_LAB_IP.srv), prefix: 24, gateway: ip(GATEWAY), dns: ip('127.0.0.1') });
    srv.setServices({
      ...srv.services,
      dhcp: { ...srv.services.dhcp, enabled: false },
      ssh: { enabled: true, users: [{ name: 'ana', password: 'ana1' }, { name: 'admin', password: 'netfix' }] },
    });
    pcAt(t, 220, 'PC0', sw, 'FastEthernet0/1', FTP_LAB_IP.pc0, 'windows');
    const pc1 = pcAt(t, 460, 'PC1', sw, 'FastEthernet0/2', FTP_LAB_IP.pc1, 'linux');
    pc1.browserUrl = `ftp://${FTP_LAB_IP.srv}/`;
    t.settle();
    // As the Settings box does: no archive needed.
    setAptInstalled(srv, 'vsftpd', true);
    rootScript(srv, SETUP);
    return t;
  },
};
