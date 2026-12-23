/** Wire-level data structures exchanged between simulated devices. */
import type { EditSpec } from '../bash/types.ts';
import type { Frame as ScreenFrame, KeyInput } from '../editors/buffer.ts';
import type { SmbReply, SmbRequest } from './smb-types.ts';

export type DhcpType = 'DISCOVER' | 'OFFER' | 'REQUEST' | 'DECLINE' | 'ACK' | 'NAK' | 'RELEASE' | 'INFORM';

export interface DhcpOptions {
  readonly messageType: DhcpType;
  /** Option 61 as lowercase hex (e.g. "01" + MAC). */
  readonly clientId?: string;
  readonly hostname?: string;
  readonly requestedIp?: number;
  readonly serverId?: number;
  readonly leaseSeconds?: number;
  readonly subnetPrefix?: number;
  readonly routers?: readonly number[];
  readonly dnsServers?: readonly number[];
  readonly domainName?: string;
  readonly netbiosServers?: readonly number[];
  readonly netbiosNodeType?: number;
  readonly tftpServers?: readonly number[];
  /** Other options configured with `option <code> …`, rendered as text. */
  readonly extra?: Readonly<Record<number, string>>;
  readonly message?: string;
  /** Option 82 present (inserted by a snooping switch or relay). */
  readonly relayAgentInfo?: boolean;
}

export interface DhcpMessage {
  readonly op: 'BOOTREQUEST' | 'BOOTREPLY';
  readonly xid: number;
  readonly ciaddr: number;
  readonly yiaddr: number;
  readonly siaddr: number;
  readonly giaddr: number;
  /** Relay agents it went through (BOOTP hops); absent: none. */
  readonly hops?: number;
  readonly chaddr: string;
  readonly broadcastFlag: boolean;
  readonly file?: string;
  readonly options: DhcpOptions;
}

/** A NetBIOS name: up to 15 characters (upper case) and its type suffix (<00> workstation, <20> file server). */
export interface NbnsName {
  readonly name: string;
  readonly suffix: number;
  readonly group: boolean;
}

/** NBNS opcodes (RFC 1002 4.2.1.1): what a WINS client asks of its server, besides a query. */
export type NbnsOpcode = 'query' | 'registration' | 'release' | 'refresh';

/**
 * NetBIOS Name Service (UDP 137): a name query (NB, broadcast in B-node, unicast to a WINS server), a node status
 * request (NBSTAT), or a registration, refresh or release of a name with a WINS server.
 */
export interface NbnsMessage {
  readonly id: number;
  readonly response: boolean;
  readonly type: 'NB' | 'NBSTAT';
  readonly name: string;
  readonly suffix: number;
  readonly broadcast: boolean;
  /** Absent: a query. */
  readonly opcode?: NbnsOpcode;
  /** Recursion desired: asked of a WINS server. */
  readonly rd?: boolean;
  /** The name registered or released is a group name. */
  readonly group?: boolean;
  /** Seconds the name lives (asked in a registration, granted in its answer and in a query answer). */
  readonly ttl?: number;
  /** 0 when absent; 3 NAM_ERR (no such name), 5 RFS_ERR (refused). */
  readonly rcode?: number;
  readonly addresses?: readonly number[];
  readonly names?: readonly NbnsName[];
  readonly mac?: string;
}

export interface UdpDatagram {
  readonly sport: number;
  readonly dport: number;
  readonly dhcp?: DhcpMessage;
  readonly dns?: DnsMessage;
  readonly nbns?: NbnsMessage;
  /** IKE (UDP 500) between IPsec peers. */
  readonly isakmp?: IsakmpMessage;
  /** WireGuard message (UDP 51820 by default). */
  readonly wg?: WgMessage;
}

// ---------------------------------------------------------------- SFTP

/** SFTP requests (OpenSSH sftp-server), paths absolute or relative to the login directory. */
export type SftpOp =
  | { readonly op: 'realpath'; readonly path: string }
  | { readonly op: 'list'; readonly path: string }
  | { readonly op: 'stat'; readonly path: string }
  | { readonly op: 'read'; readonly path: string }
  | { readonly op: 'write'; readonly path: string; readonly data: string }
  | { readonly op: 'mkdir'; readonly path: string }
  | { readonly op: 'rmdir'; readonly path: string }
  | { readonly op: 'remove'; readonly path: string }
  | { readonly op: 'rename'; readonly path: string; readonly to: string }
  | { readonly op: 'chmod'; readonly path: string; readonly mode: number };

export interface SftpEntry {
  readonly name: string;
  readonly kind: 'file' | 'dir' | 'link' | 'other';
  readonly size: number;
  readonly mode: number;
  readonly mtime: number;
  readonly owner: string;
  readonly group: string;
}

export interface SftpResult {
  readonly status: 'ok' | 'no-such-file' | 'permission-denied' | 'failure';
  readonly message?: string;
  readonly path?: string;
  readonly entries?: readonly SftpEntry[];
  readonly entry?: SftpEntry;
  readonly data?: string;
}

// ---------------------------------------------------------------- VPN

/**
 * IKE main mode + quick mode, condensed to four messages. The pre-shared key never travels: each side
 * proves it with sha256(psk ‖ nonces ‖ role) (base64).
 */
export type IsakmpMessage =
  | { readonly kind: 'mm1'; readonly ispi: string; readonly policies: readonly IkeProposal[]; readonly nonce: string }
  | { readonly kind: 'mm2'; readonly ispi: string; readonly rspi: string; readonly policy: IkeProposal; readonly nonce: string; readonly auth: string }
  | { readonly kind: 'mm3'; readonly ispi: string; readonly rspi: string; readonly auth: string; readonly qm: QuickModeOffer }
  | { readonly kind: 'qm2'; readonly ispi: string; readonly spi: number; readonly transforms: readonly string[] }
  | { readonly kind: 'notify'; readonly ispi: string; readonly reason: 'no-proposal' | 'auth' | 'qm' };

export interface IkeProposal {
  readonly encryption: string;
  readonly hash: string;
  readonly auth: string;
  readonly group: number;
}

export interface QuickModeOffer {
  /** Proxy identities: the initiator's local and remote networks (from its crypto ACL). */
  readonly local: { readonly ip: number; readonly prefix: number };
  readonly remote: { readonly ip: number; readonly prefix: number };
  readonly transforms: readonly string[];
  /** SPI the initiator wants to receive with. */
  readonly spi: number;
}

/** ESP: the protected packet travels inside (the simulator does not encrypt the bytes). */
export interface EspPayload {
  readonly spi: number;
  readonly seq: number;
  readonly inner: IpPacket;
}

export type WgMessage =
  /** `timestamp`: TAI64N in hex, authenticated by the proof; the responder ignores one not newer than the last. */
  | { readonly kind: 'initiation'; readonly sender: number; readonly publicKey: string; readonly timestamp: string; readonly proof: string }
  | { readonly kind: 'response'; readonly sender: number; readonly receiver: number; readonly publicKey: string; readonly proof: string }
  | { readonly kind: 'data'; readonly receiver: number; readonly counter: number; readonly inner: IpPacket }
  | { readonly kind: 'keepalive'; readonly receiver: number; readonly counter: number };

// ---------------------------------------------------------------- DNS

export type DnsType = 'A' | 'CNAME' | 'MX' | 'NS' | 'TXT' | 'PTR' | 'SOA';
export type DnsRcode = 'NOERROR' | 'NXDOMAIN' | 'SERVFAIL' | 'REFUSED';

export interface DnsAnswer {
  readonly name: string;
  readonly type: DnsType;
  readonly ttl: number;
  /** A: dotted IP; CNAME/NS/PTR: name; MX: exchange; TXT: text; SOA: mname rname serial… */
  readonly data: string;
  readonly priority?: number;
}

export interface DnsMessage {
  readonly id: number;
  readonly response: boolean;
  readonly qname: string;
  readonly qtype: DnsType;
  readonly rcode?: DnsRcode;
  readonly authoritative?: boolean;
  /** Recursion desired (queries) / echoed in answers. */
  readonly rd?: boolean;
  /** Recursion available (answers from a recursive server). */
  readonly ra?: boolean;
  readonly answers?: readonly DnsAnswer[];
  readonly authority?: readonly DnsAnswer[];
  /** Glue: addresses of the name servers named in a referral. */
  readonly additional?: readonly DnsAnswer[];
}

// ---------------------------------------------------------------- TCP + applications

export type TcpFlag = 'SYN' | 'ACK' | 'PSH' | 'FIN' | 'RST';

export type HttpMethod = 'GET' | 'HEAD' | 'POST';
export type HttpHeaders = Readonly<Record<string, string>>;

export interface MailMessage {
  readonly from: string;
  readonly to: readonly string[];
  readonly subject: string;
  readonly body: string;
  readonly date: number;
  /** Relay hops so far (a mail-loop guard, like counting Received: headers). */
  readonly hops?: number;
}

/** Application data carried in a TCP segment (one request and one response per connection). */
export type AppPayload =
  | { readonly app: 'HTTP'; readonly kind: 'request'; readonly method: HttpMethod; readonly host: string; readonly path: string;
    /** Lower-case header names: cookie, authorization, content-type… */
    readonly headers?: HttpHeaders; readonly body?: string }
  | { readonly app: 'HTTP'; readonly kind: 'response'; readonly status: number; readonly reason: string; readonly server: string; readonly contentType: string; readonly body: string;
    /** Lower-case header names: location, set-cookie (one per line), www-authenticate… */
    readonly headers?: HttpHeaders }
  | { readonly app: 'SMTP'; readonly kind: 'request'; readonly helo: string; readonly mail: MailMessage }
  | { readonly app: 'SMTP' | 'POP3' | 'IMAP'; readonly kind: 'reply'; readonly code: string; readonly text: string; readonly messages?: readonly MailMessage[] }
  | { readonly app: 'POP3' | 'IMAP'; readonly kind: 'request'; readonly user: string; readonly password: string }
  | { readonly app: 'SSH'; readonly kind: 'auth'; readonly user: string; readonly password: string; readonly clientOs: string;
    /** none = handshake only (host key, methods, challenge); absent = password (older clients). */
    readonly method?: 'none' | 'password' | 'publickey';
    /** none: random nonce the server must sign with its host key. */
    readonly nonce?: string;
    /** password/publickey: the challenge received in the handshake (identifies the connection). */
    readonly challenge?: string;
    /** publickey: the public key line and its signature over the challenge, user and key. */
    readonly key?: string;
    readonly signature?: string;
    /** `sftp`/`scp`: open the sftp subsystem instead of a shell. */
    readonly subsystem?: 'sftp' }
  /** SMB2: a request on a share and the server's NT status (kinds of their own: no other app narrows to them). */
  | { readonly app: 'SMB'; readonly kind: 'smb-request'; readonly smb: SmbRequest }
  | { readonly app: 'SMB'; readonly kind: 'smb-reply'; readonly smb: SmbReply }
  /**
   * 0.127.0, FTP (vsftpd): the login, then one command per file operation, in clear text (the simulation shows USER and
   * PASS as they travel). The file data rides on the control connection: there is no separate data channel here.
   */
  | { readonly app: 'FTP'; readonly kind: 'ftp-login'; readonly user: string; readonly password: string; readonly secured?: boolean }
  | { readonly app: 'FTP'; readonly kind: 'ftp-command'; readonly session: string; readonly command: string; readonly req: SftpOp; readonly secured?: boolean }
  | { readonly app: 'FTP'; readonly kind: 'ftp-reply'; readonly code: number; readonly text: string; readonly session?: string; readonly result?: SftpResult; readonly data?: string; readonly secured?: boolean }
  /**
   * 0.128.0: the greeting a client reads when it connects (220 and ftpd_banner), and RFC 2228's AUTH: a security
   * mechanism for the control connection, which only a registered extension answers (services/ftp-security.ts);
   * `secured` on the login says the client negotiated it. `data`: what the mechanism sends back (opaque here).
   */
  | { readonly app: 'FTP'; readonly kind: 'ftp-hello' }
  | { readonly app: 'FTP'; readonly kind: 'ftp-auth'; readonly mechanism: string }
  /**
   * 0.129.0: before each listing or transfer, how its data connection opens: passive (PASV, or EPSV when `extended`:
   * the server names a port) or active (PORT: the client names its `ip` and `port`). The data itself still travels on
   * the control connection, in the command's reply.
   */
  | { readonly app: 'FTP'; readonly kind: 'ftp-data'; readonly session: string; readonly mode: 'passive' | 'active'; readonly extended?: boolean; readonly ip?: number; readonly port?: number; readonly secured?: boolean }
  | { readonly app: 'SSH'; readonly kind: 'command'; readonly session: string; readonly line: string }
  /** One SFTP request on an sftp session. */
  | { readonly app: 'SSH'; readonly kind: 'sftp'; readonly session: string; readonly req: SftpOp }
  /** Ctrl+C / Ctrl+D typed in the remote terminal. */
  | { readonly app: 'SSH'; readonly kind: 'key'; readonly session: string; readonly key: 'int' | 'eof' }
  /** 0.108.0: a program's own text over TCP (shells/program-net.ts): one message, and the reply the same way. */
  | { readonly app: 'TCP'; readonly kind: 'data'; readonly text: string }
  /** Remote editor: save the buffer, or close the editor (the remote command continues). */
  | { readonly app: 'SSH'; readonly kind: 'edit'; readonly session: string; readonly action: 'save' | 'close'; readonly path?: string; readonly content?: string }
  /** Full-screen remote program (mc): a key (or only a redraw) and the terminal size. */
  | { readonly app: 'SSH'; readonly kind: 'screen'; readonly session: string; readonly key?: KeyInput; readonly width: number; readonly height: number }
  | { readonly app: 'SSH'; readonly kind: 'output'; readonly ok: boolean; readonly lines: readonly string[]; readonly session?: string; readonly prompt?: string; readonly closed?: boolean; readonly secret?: boolean;
    /** Handshake: the server's host key (public line), the authentication methods it accepts and the challenge (base64). */
    /** sftp session: the answer to the request. */
    readonly sftp?: SftpResult;
    readonly hostKey?: string;
    readonly methods?: readonly string[];
    readonly challenge?: string;
    /** Handshake: signature of the client's nonce and the challenge with the host key. */
    readonly hostSignature?: string;
    /** A remote program opened an editor (nano/vim): the client shows it full screen. */
    readonly edit?: EditSpec;
    /** Result of an edit/save request: null when written. */
    readonly saveError?: string | null;
    /** Exit status of the remote shell when the session closes. */
    readonly status?: number;
    /** Frame of the remote full-screen program, while one runs. */
    readonly screen?: ScreenFrame };

export interface TcpSegment {
  readonly sport: number;
  readonly dport: number;
  readonly flags: readonly TcpFlag[];
  readonly seq: number;
  readonly ack: number;
  readonly data?: AppPayload;
}

export type IcmpType = 'echo-request' | 'echo-reply' | 'unreachable' | 'ttl-exceeded';

/** Code of a destination unreachable: network (0), host (1), port (3) or administratively prohibited (13). */
export type UnreachableCode = 'net' | 'host' | 'port' | 'admin';

/** The start of the packet an ICMP error answers (its IP header and first 8 bytes: the ports). */
export interface IcmpQuote {
  readonly protocol: 'tcp' | 'udp';
  readonly src: number;
  readonly dst: number;
  readonly sport: number;
  readonly dport: number;
}

export interface IcmpMessage {
  readonly type: IcmpType;
  readonly id: number;
  readonly seq: number;
  /** Only for 'unreachable' (host when absent). */
  readonly code?: UnreachableCode;
  /** An error about a TCP or UDP packet quotes it, so the sender can tell which connection failed. */
  readonly orig?: IcmpQuote;
}

/** The quote an ICMP error carries for a TCP or UDP packet (none for ICMP). */
export function icmpQuote(p: IpPacket): IcmpQuote | undefined {
  if (p.tcp) return { protocol: 'tcp', src: p.src, dst: p.dst, sport: p.tcp.sport, dport: p.tcp.dport };
  if (p.udp) return { protocol: 'udp', src: p.src, dst: p.dst, sport: p.udp.sport, dport: p.udp.dport };
  return undefined;
}

export interface IpPacket {
  readonly src: number;
  readonly dst: number;
  readonly ttl: number;
  readonly protocol: 'icmp' | 'udp' | 'tcp' | 'esp';
  readonly icmp?: IcmpMessage;
  readonly udp?: UdpDatagram;
  readonly tcp?: TcpSegment;
  readonly esp?: EspPayload;
}

export interface ArpMessage {
  readonly op: 'request' | 'reply';
  readonly senderMac: string;
  readonly senderIp: number;
  readonly targetMac: string;
  readonly targetIp: number;
}

export interface Frame {
  readonly src: string;
  readonly dst: string;
  /** 802.1Q tag; undefined = untagged. */
  readonly vlan?: number;
  readonly arp?: ArpMessage;
  readonly ip?: IpPacket;
  /** A spanning tree BPDU (PVST+, to 0100.0ccc.cccd). */
  readonly bpdu?: Bpdu;
}

/** Configuration BPDU: what the sending port advertises for its VLAN. */
export interface Bpdu {
  readonly vlan: number;
  readonly rootPriority: number;
  readonly rootMac: string;
  readonly cost: number;
  readonly bridgePriority: number;
  readonly bridgeMac: string;
  /** "128.25" */
  readonly port: string;
}

/** Destination of PVST+ BPDUs. */
export const PVST_MAC = '01000ccccccd';

export const DHCP_SERVER_PORT = 67;
export const DHCP_CLIENT_PORT = 68;
export const DNS_PORT = 53;
export const WELL_KNOWN_PORTS: Readonly<Record<number, string>> = {
  21: 'FTP', 22: 'SSH', 25: 'SMTP', 53: 'DNS', 80: 'HTTP', 110: 'POP3', 139: 'SMB', 143: 'IMAP', 445: 'SMB',
};
export const DEFAULT_TTL = 255;
export const PC_TTL = 128;
/** Initial TTL of Linux (net.ipv4.ip_default_ttl). */
export const LINUX_TTL = 64;

/** DNS-format protocols on their own ports: mDNS and LLMNR. */
const DNS_LIKE: Readonly<Record<number, string>> = { 5353: 'MDNS', 5355: 'LLMNR' };

/** Label used by the simulation event list: DHCP, DNS, ARP, ICMP, HTTP, SMTP, POP3, IMAP, SSH or TCP. */
export function frameProtocol(frame: Frame): string {
  if (frame.bpdu) return 'STP';
  if (frame.arp) return 'ARP';
  const ip = frame.ip;
  if (!ip) return 'Ethernet';
  if (ip.udp?.dhcp) return 'DHCP';
  if (ip.udp?.dns) return DNS_LIKE[ip.udp.dport] ?? DNS_LIKE[ip.udp.sport] ?? 'DNS';
  if (ip.udp?.nbns) return 'NBNS';
  if (ip.udp?.isakmp) return 'ISAKMP';
  if (ip.udp?.wg) return 'WireGuard';
  if (ip.esp) return 'ESP';
  if (ip.icmp) return 'ICMP';
  if (ip.tcp) {
    if (ip.tcp.data) return ip.tcp.data.app;
    return tcpService(ip.tcp) === 'SMB' ? 'SMB' : 'TCP';
  }
  return 'IPv4';
}

/** Name of the application on a TCP connection, from its well-known port. */
export function tcpService(seg: TcpSegment): string {
  return WELL_KNOWN_PORTS[seg.dport] ?? WELL_KNOWN_PORTS[seg.sport] ?? 'TCP';
}
