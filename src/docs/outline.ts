/**
 * Order of the Ayuda tab (español): a group per device in the order of the palette (PC, Servidor, Switch
 * IOS, Router IOS, Router GNU/Linux, WAN del ISP) and, inside each one, its services in the order of its window. Every page of
 * the documentation appears exactly once (tests/docs/docs.test.ts).
 */
import type { GroupIcon } from './types.ts';
import { labsOutline } from './labs.ts';

export interface OutlineGroup {
  readonly id: string;
  readonly title: string;
  readonly icon?: GroupIcon;
  /** Sections in order: a title (null: no subheading) and the ids of its pages. */
  readonly sections: readonly (readonly [string | null, readonly string[]])[];
}

export const OUTLINE: readonly OutlineGroup[] = [
  { id: 'netfix', title: 'Netfix', sections: [[null, ['inicio', 'dibujo', 'guardar', 'simulacion', 'configuracion', 'usuarios', 'huevos']]] },
  {
    id: 'pc', title: 'PC', icon: 'pc', sections: [
      ['Equipo', ['pc-ip', 'pc-equipo']],
      ['Terminal Windows', ['windows-cmd']],
      ['Midnight Commander', ['mc']],
      ['Terminal GNU/Linux', ['linux-intro', 'linux-ficheros', 'linux-programas', 'linux-red', 'linux-apt', 'nano', 'vim']],
      ['bash: lenguaje', ['bash-sintaxis', 'bash-expansiones', 'bash-control', 'bash-funciones', 'bash-redirecciones']],
      ['bash: referencia', ['bash-variables', 'bash-opciones', 'bash-interactivo', 'bash-53', 'bash-builtins']],
      ['Navegador y correo', ['pc-apps']],
      // Clients by service: graphical first, then text (mc), then the terminal.
      ['SSH, SFTP y FTP', ['pc-archivos', 'pc-mc-remoto', 'pc-ftp', 'srv-sftp', 'pc-ssh']],
      ['Samba/SMB', ['pc-explorador', 'srv-samba-clientes']],
    ],
  },
  {
    id: 'servidor', title: 'Servidor', icon: 'server', sections: [
      ['General', ['srv-intro']],
      ['SSH', ['srv-ssh', 'srv-ssh-claves', 'srv-sshd-config']],
      ['DHCP', ['srv-dhcp']],
      ['DNS', ['srv-dns', 'srv-dns-names']],
      ['HTTP', ['srv-http', 'srv-apache', 'srv-webadmin', 'srv-roundcube']],
      ['Correo', ['srv-mail']],
      ['FTP', ['srv-ftp']],
      ['Samba', ['srv-samba', 'win-compartir']],
      ['Configuración y registros', ['srv-config-logs']],
    ],
  },
  { id: 'switch', title: 'Switch IOS', icon: 'switch', sections: [['CLI de IOS', ['ios-cli', 'ios-show']], ['Interfaces y VLAN', ['ios-otros']], ['Spanning tree', ['ios-stp']], ['Gestión web', ['ios-web']]] },
  { id: 'router', title: 'Router IOS', icon: 'router', sections: [['DHCP', ['ios-dhcp', 'ios-reservas', 'ios-relay']], ['NAT y ACL', ['ios-nat', 'ios-acl']], ['VPN', ['ios-ipsec']]] },
  { id: 'linuxrouter', title: 'Router GNU/Linux', icon: 'linuxrouter', sections: [['Parámetros', ['linux-router']], ['Cortafuegos', ['linux-nftables']], ['VPN', ['linux-wireguard']]] },
  { id: 'nube', title: 'WAN del ISP', icon: 'cloud', sections: [[null, ['inet-cloud', 'inet-dns']]] },
  { id: 'red', icon: 'network', title: 'Conceptos de red', sections: [[null, ['red-broadcast', 'red-nombres', 'inet-trace']]] },
  labsOutline('es-ES', 'Laboratorios'),
];
