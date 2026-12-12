/**
 * A program's TCP sockets (0.108.0): what an extension program (shells/programs.ts) sends and receives over the
 * simulated network, as text, with Netfix's TCP of one message and its reply per connection (net/tcp.ts). The client
 * side waits synchronously: the network of the page moves meanwhile. The server side answers each message from its
 * handler, at once.
 * shortcut: synchronous, so it does not reach out of the page (another page's lab over a linked device): such a
 * connection times out. Make the calls steps (live waits) if a course needs it.
 */
import type { Host } from '../devices/host.ts';
import type { TcpResult } from '../net/tcp.ts';
import { runSteps, untilDone } from '../net/live-wait.ts';
import { formatIp } from '../core/ip.ts';
import { resolveHostSteps, tcpCall } from './net-tools.ts';

/** Why a connection did not go through, as the errno a socket gets. */
export type NetError = 'refused' | 'unreachable' | 'timeout' | 'unresolved';

export interface ProgramNet {
  /** An address or a host name (hosts file, DNS…) as an IPv4 address; null when it does not resolve. */
  resolve(name: string): string | null;
  /** Whether a port takes connections (the handshake alone): null when it does, else why not. */
  connect(ip: string, port: number, timeoutMs: number): NetError | null;
  /** One message and its reply (empty when the server sends nothing back). */
  send(ip: string, port: number, text: string, timeoutMs: number): { readonly reply: string } | { readonly error: NetError };
  /**
   * Takes the connections to a port: each message gets the handler's reply (null resets the connection). False when
   * the port is taken. The program must unlisten when it ends.
   */
  listen(port: number, handler: (text: string, peer: { readonly ip: string; readonly port: number }) => string | null): boolean;
  unlisten(port: number): void;
}

const errorOf = (r: TcpResult): NetError | null => (r.kind === 'ok' ? null : r.kind === 'refused' ? 'refused' : r.kind === 'timeout' ? 'timeout' : 'unreachable');

/** The ports programs listen on, per host, with the program's name (each run may close only its own). */
const FIRST_FREE_PORT = 1024;
const MAX_PORT = 65535;
const opened = new WeakMap<Host, Map<number, string>>();

/** For ss: the ports programs listen on and who (sorted by port). */
export function programPorts(host: Host): { readonly port: number; readonly process: string }[] {
  return [...(opened.get(host) ?? new Map<number, string>())].sort((a, b) => a[0] - b[0]).map(([port, process]) => ({ port, process }));
}

/** `process`: the program's name, as ss -p shows it. */
export function programNet(host: Host, process = 'program', system: 'linux' | 'windows' = 'linux'): ProgramNet {
  const ports = opened.get(host) ?? new Map<number, string>();
  opened.set(host, ports);
  const mine = new Set<number>();
  const address = (name: string): number | null => {
    const r = runSteps(host.hooks, resolveHostSteps(host, name, system));
    return r.kind === 'ip' ? r.ip : null;
  };
  return {
    resolve: (name) => {
      const ip = address(name);
      return ip === null ? null : formatIp(ip);
    },
    connect: (ip, port, timeoutMs) => {
      const dst = address(ip);
      if (dst === null) return 'unresolved';
      const r = runSteps(host.hooks, untilDone<string>((done) => host.tcp.probe(dst, port, done, timeoutMs), timeoutMs + 500));
      return r === 'open' ? null : r === 'closed' ? 'refused' : r === 'filtered' || r === undefined ? 'timeout' : 'unreachable';
    },
    send: (ip, port, text, timeoutMs) => {
      const dst = address(ip);
      if (dst === null) return { error: 'unresolved' };
      const r = tcpCall(host, dst, port, { app: 'TCP', kind: 'data', text }, timeoutMs);
      const error = errorOf(r);
      if (error !== null) return { error };
      return { reply: r.kind === 'ok' && r.reply.app === 'TCP' ? r.reply.text : '' };
    },
    listen: (port, handler) => {
      // shortcut: the well-known ports (below 1024) stay the services' (a Server turns them on and off itself); a program
      // there would clash with them. Upgrade if a lab needs a program on one.
      if (port < FIRST_FREE_PORT || port > MAX_PORT || host.tcp.isListening(port)) return false;
      ports.set(port, process);
      mine.add(port);
      host.tcp.listen(port, (req, peer) => {
        const reply = handler(req.app === 'TCP' ? req.text : '', { ip: formatIp(peer.ip), port: peer.port });
        return reply === null ? null : { app: 'TCP', kind: 'data', text: reply };
      });
      return true;
    },
    unlisten: (port) => {
      if (!mine.delete(port)) return;
      ports.delete(port);
      host.tcp.unlisten(port);
    },
  };
}
