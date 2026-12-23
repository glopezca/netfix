/**
 * Package subpath `@glopezca/netfix/topology` (PUBLIC-API.md §3.1, runtime-neutral). Re-exports are allowed in entry files
 * (P5). Importing `Topology` loads `net/topology.ts`, which fills the load-time registries (R7). Not imported by `ui/main.ts`.
 */
export { FILE_VERSION, validateFile, TopologyFileError } from '../net/topology-file.ts';
export type { TopologyFileErrorCode } from '../net/topology-file.ts';
export { Topology } from '../net/topology.ts';
export type { TopologyFile, DeviceRecord, PcRecord, ServerRecord, DeviceKind } from '../net/topology.ts';
export { EXAMPLES } from '../net/examples.ts';
export type { Example } from '../net/examples.ts';
// Labs of an extension (0.99.0): a lab and its mission, built with the classes below.
export { registerLab } from '../labs/extension-labs.ts';
// A PC's system and terminals (0.100.0): Linux, Windows, or both (MultiOS), as the question when placing one.
export { choosePcSystem, hasSystem } from '../net/device-apps.ts';
export type { PcSystem } from '../net/device-apps.ts';
export type { ExtensionLab } from '../labs/extension-labs.ts';
export { missionById } from '../labs/missions.ts';
export type { Mission } from '../labs/missions.ts';
export type { MissionItem } from '../labs/mission-plans.ts';
export type { LabGroupId } from '../labs/lab-groups.ts';
export type { Server } from '../devices/server.ts';
export type { Pc } from '../devices/pc.ts';
export type { Switch } from '../devices/switch.ts';
export { LABS_ES } from '../i18n/es-ES/labs.ts';
export { declareDeviceKind, deviceKinds, registerDeviceKind } from '../net/device-kinds.ts';
export type { BuiltinDeviceKind, DeviceKindDef, ExtensionDevice } from '../net/device-kinds.ts';

// Extension SDK (S23): what a device kind or a code lab built outside the core uses (PUBLIC-API.md §3.5). Same modules as
// the core's own devices, so classes and the simulation are shared with every other subpath.
export { deviceKindDef } from '../net/device-kinds.ts';
export type { NetDevice } from '../net/network.ts';
export type { Frame, IpPacket } from '../net/packets.ts';
export type { SimClock } from '../core/clock.ts';
export { macFromSeed } from '../core/mac.ts';
export { formatIp, formatMask, parseIp, parseMask } from '../core/ip.ts';
export { DETACHED, macPlus } from '../devices/hooks.ts';
export type { DeviceHooks } from '../devices/hooks.ts';
export { CloudPort } from '../devices/cloud-port.ts';
export { defaultPort, portFromJson, portToJson, validatePort } from '../devices/cloud-config.ts';
export type { CloudPortSettings } from '../devices/cloud-config.ts';
export { Host } from '../devices/host.ts';
export type { HostOs } from '../devices/host.ts';
export type { Cred, Vfs } from '../bash/vfs.ts';
export { createShell, defaultUser } from '../shells/factory.ts';
// Terminal programs of an extension (S24 of FixIT Classroom): /usr/bin or %PATH%, with the user's permissions.
export { registerProgram } from '../shells/programs.ts';
export type { FileEntry, HostFiles, ProgramCall, ProgramDef, ProgramDoc, ProgramInput, ProgramRun, ProgramSystem, ProgramWait } from '../shells/programs.ts';
export type { NetError, ProgramNet } from '../shells/program-net.ts';
export { hostFiles } from '../shells/host-files.ts';
export { defaultLinuxUser, hostSystem, hostUsers } from '../shells/host-system.ts';
export { consoleAccountError, setConsoleAccount } from '../shells/console-account.ts';
export { hashPassword } from '../shells/system-accounts.ts';
export type { ConsoleAccount } from '../shells/console-account.ts';
export { windowsAccount } from '../shells/win-system.ts';
// FastCGI servers of an extension (0.121.0): Apache's mod_proxy_fcgi hands them requests; the package
// that brings one runs its maintainer scripts and its systemd unit, as Netfix's own packages.
export { registerFastCgi } from '../devices/server-web.ts';
export type { FastCgiAnswer, FastCgiBackend, FastCgiRequest } from '../services/apache/fcgi.ts';
export { registerPackageScript } from '../shells/apt-scripts.ts';
export type { PackageScript } from '../shells/apt-scripts.ts';
export { registerPkgUnit } from '../net/pkg-units.ts';
// 0.123.0: an extension's filetype for vim and batcat (syntax highlighting), built on Netfix's (syntaxOf('html')).
export { registerFiletype, syntaxOf } from '../editors/vim-syntax.ts';
export type { SynGroup, Syntax, SyntaxRegion, SyntaxRule } from '../editors/vim-syntax.ts';
export type { PkgUnit } from '../net/pkg-units.ts';
// 0.128.0: RFC 2228 security on FTP (AUTH): vsftpd's ssl_enable and the Files app's protocols an extension adds.
export { ftpServerSecurity, registerFtpClientSecurity, registerFtpServerSecurity } from '../services/ftp-security.ts';
export type { FtpClientSecurity, FtpSecurityReply, FtpServerSecurity } from '../services/ftp-security.ts';
export { parseVsftpd, VSFTPD_CONF } from '../services/vsftpd-conf.ts';
export type { VsftpdConf } from '../services/vsftpd-conf.ts';
// 0.133.1: SMB shares as folders of a device's disk, for an embedding page's file browser (as the PC's explorer).
export { parseAddress, shownPath } from '../clients/smb-mount.ts';
export type { Address, MountFailure } from '../clients/smb-mount.ts';
export { closeShare, connectShare, openShares, shareMountedAt, terminalAccount } from '../clients/smb-shares.ts';
export type { OpenShare, ShareResult, TerminalAccount } from '../clients/smb-shares.ts';
export { freeDrives } from '../shells/win-smb.ts';
export { ANONYMOUS } from '../clients/smb-client.ts';
export type { SmbLogin } from '../clients/smb-client.ts';
