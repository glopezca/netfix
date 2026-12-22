/**
 * RFC 2228 security on FTP's control connection (0.128.0): Netfix's vsftpd is built without one (ssl_enable=YES does
 * not start) and its clients send none. An extension may add a mechanism: on the server side it decides whether that
 * configuration starts, answers AUTH and may refuse logins on a channel left unprotected; on the client side it adds a
 * protocol to the PC's Files app and checks what the server sends after AUTH (a certificate, say) before logging in.
 */
import type { Host } from '../devices/host.ts';

export interface FtpSecurityReply {
  readonly code: number;
  readonly text: string;
  /** What the mechanism sends the client after AUTH (opaque to Netfix). */
  readonly data?: string;
}

export interface FtpServerSecurity {
  /** In place of "SSL support not compiled in": null when vsftpd may start with this configuration. */
  startError(host: Host, conf: string): string | null;
  /** AUTH <mechanism>, while the configuration turns the security on. */
  auth(host: Host, conf: string, mechanism: string): FtpSecurityReply;
  /** A login on a channel protected (`secured`) or not: a refusal, or null to go on as vsftpd does. */
  login(host: Host, conf: string, anonymous: boolean, secured: boolean): FtpSecurityReply | null;
}

export interface FtpClientSecurity {
  /** The protocol's value in the Files app (not sftp or ftp) and its name in the list. */
  readonly id: string;
  readonly label: string;
  /** What the client sends with AUTH. */
  readonly mechanism: string;
  /** What the server sent after AUTH: null to go on, or the error to show; `confirm` asks the user (yes or no). */
  accept(host: Host, server: string, data: string, confirm: (text: string) => boolean): string | null;
}

let server: FtpServerSecurity | null = null;
const clients: FtpClientSecurity[] = [];

export function registerFtpServerSecurity(s: FtpServerSecurity | null): void {
  server = s;
}

export function ftpServerSecurity(): FtpServerSecurity | null {
  return server;
}

/** Adds (or replaces, by id) a client mechanism. */
export function registerFtpClientSecurity(c: FtpClientSecurity): void {
  if (c.id === 'sftp' || c.id === 'ftp') throw new Error(`ftp-security: ${c.id} is Netfix's own protocol`);
  const at = clients.findIndex((x) => x.id === c.id);
  if (at >= 0) clients.splice(at, 1, c);
  else clients.push(c);
}

export function ftpClientSecurities(): readonly FtpClientSecurity[] {
  return clients;
}
