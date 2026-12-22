/** Documentation (0.128.0): FTP with vsftpd, its clients (Ubuntu's ftp, Windows' ftp.exe, the Files app and mc) and their commands. */
import type { DocPage } from '../types.ts';
import { check, code, exercise, h, list, note, p, table, term, tip, warn } from '../types.ts';

const MD = 'https://github.com/glopezca/netfix/blob/main/';

export const FTP_DOCS: readonly DocPage[] = [
  {
    id: 'srv-ftp',
    title: 'FTP: vsftpd and the ftp client',
    summary: 'The vsftpd FTP server (installing it, /etc/vsftpd.conf, anonymous users, chroot), Ubuntu\'s ftp client (tnftp) and Windows\' ftp.exe with all their commands, and how FTP, SFTP and FTPS differ.',
    markdownBase: MD,
    blocks: [
      p('**FTP** (File Transfer Protocol, RFC 959) is the classic protocol to upload and download files: the client opens a **control** connection to **TCP port 21**, identifies itself with `USER` and `PASS` and sends commands (`LIST`, `RETR`, `STOR`…); each reply starts with a three-digit code (220 welcome, 230 logged in, 226 transfer complete, 530 not logged in, 550 not allowed). **Everything travels in clear text**, the password too: in Simulation, the FTP filter shows the packet with USER and PASS.'),
      note('In Netfix each file\'s data travels on the control connection itself: there is no separate data connection (port 20 or passive mode). The clients still write their «229 Entering Extended Passive Mode» or «200 PORT command successful» lines, as the real ones do.'),
      h('The server: vsftpd'),
      table(['Where', 'What to do'], [
        ['The server\'s terminal', '`sudo apt install vsftpd`: installs the package (and ssl-cert), creates /srv/ftp and starts the **vsftpd** unit, listening on TCP 21. `systemctl status vsftpd`, `systemctl restart vsftpd` and `journalctl -u vsftpd` as for any service.'],
        ['/etc/vsftpd.conf', 'Ubuntu\'s configuration, with its comments. It is read when the service starts or restarts: after editing it, `sudo systemctl restart vsftpd`.'],
        ['/etc/ftpusers', 'Users who can **never** log in over FTP (root, daemon, bin…), even with the right password.'],
      ]),
      table(['/etc/vsftpd.conf directive', 'Effect (Ubuntu\'s value)'], [
        ['local_enable=YES', 'System users log in with their password and start in their home folder.'],
        ['write_enable=YES', 'Allows uploading, creating folders, renaming and deleting. Ubuntu ships it commented out (`#write_enable=YES`): without it, «550 Permission denied.».'],
        ['anonymous_enable=YES', 'Anonymous access (user `anonymous` or `ftp`, any password), locked in /srv/ftp and as the nobody user. NO by default.'],
        ['anon_upload_enable · anon_mkdir_write_enable', 'Anonymous users may upload or create folders (write_enable and the folder\'s permissions are needed too).'],
        ['chroot_local_user=YES', 'Locks each user in their home folder: their `/` is their home. vsftpd 3 refuses when that folder is writable by them («500 OOPS: vsftpd: refusing to run with writable root inside chroot()»); `allow_writeable_chroot=YES` allows it.'],
        ['ftpd_banner=TEXT', 'What the server says on connecting, after the 220.'],
        ['ssl_enable=YES', 'FTP over TLS (FTPS). Netfix\'s vsftpd is built without SSL: it does not start and the journal says «500 OOPS: SSL: ssl_enable is set but SSL support not compiled in». A Netfix extension may add it.'],
      ]),
      warn('If it does not start', 'A wrong line leaves the unit failed with vsftpd\'s error in the journal: «unrecognised variable in config file: …», «bad bool value in config file for: …» (use YES or NO), or listen and listen_ipv6 together. Fix the line and `sudo systemctl restart vsftpd`.'),
      h('The ftp client on GNU/Linux'),
      p('Ubuntu brings no FTP client: `ftp` answers «Command \'ftp\' not found, but can be installed with: sudo apt install tnftp». Install it with `sudo apt install tnftp` (or `sudo apt install ftp`, the transitional package that brings it) or, without a network, with the **tnftp** box in the device\'s Settings tab (Packages).'),
      term('shell', 'alumno@pc1:~$ ftp 192.168.1.10\nConnected to 192.168.1.10.\n220 (vsFTPd 3.0.5)\nName (192.168.1.10:alumno): ana\n331 Please specify the password.\nPassword:\n230 Login successful.\nRemote system type is UNIX.\nUsing binary mode to transfer files.\nftp> put informe.txt\nlocal: informe.txt remote: informe.txt\n229 Entering Extended Passive Mode (|||40000|)\n150 Ok to send data.\n226 Transfer complete.\n8 bytes sent in 00:00 (3.91 KiB/s)\nftp> bye\n221 Goodbye.'),
      table(['ftp option', 'Effect'], [
        ['ftp SERVER [PORT]', 'Connects and asks for the user (Enter: yours) and the password (not shown as you type it).'],
        ['ftp USER@SERVER', 'Connects as that user: it only asks for the password.'],
        ['-n', 'No login on connecting: do it later with `user USER PASSWORD` (handy in scripts).'],
        ['-i', 'mget and mput do not ask about each file.'],
        ['-A · -p', 'Active mode · passive mode (the usual one).'],
      ]),
      h('ftp commands (ftp>)'),
      p('They may be abbreviated while unambiguous (`by` is bye). Remote paths are relative to the server folder you are in; local ones, to the local folder (lcd).'),
      table(['Command', 'What it does'], [
        ['open SERVER [PORT] · close (disconnect)', 'Connects to another server · closes the connection without leaving ftp.'],
        ['user USER [PASSWORD]', 'Logs in (again) as that user; without the password, it asks for it.'],
        ['ls [PATH] · dir [PATH]', 'Lists in long format (permissions, owner, size, date); `ls -a` includes hidden files. On Windows, ls gives the names only.'],
        ['nlist [PATH]', 'The names only.'],
        ['pwd · cd FOLDER · cdup', 'The server\'s current folder («257 "/home/ana" is the current directory») · change it («250 Directory successfully changed.») · up one level.'],
        ['lcd [FOLDER]', 'Changes the **local** folder (no folder: your home) and shows it («Local directory now: …»).'],
        ['get REMOTE [LOCAL] (recv)', 'Downloads a file to the local folder, under another name if given.'],
        ['put LOCAL [REMOTE] (send)', 'Uploads a file. When the server does not allow it: «550 Permission denied.».'],
        ['mget PATTERN… · mput PATTERN…', 'Several files (`mget *.txt`): asks about each one (y yes, n no, a all, q stop) unless `prompt` or `ftp -i`.'],
        ['mkdir · rmdir · delete FILE', 'Creates or removes an (empty) folder · deletes a file.'],
        ['rename FROM TO', 'Renames or moves («350 Ready for RNTO.» and «250 Rename successful.»).'],
        ['chmod MODE FILE', 'Octal permissions (SITE CHMOD), as in `chmod 640 notas.txt`.'],
        ['binary · ascii · type', 'Transfer type (binary by default in tnftp; ASCII on Windows) · which one is on.'],
        ['passive · prompt', 'Turns passive mode on or off · the mget and mput questions.'],
        ['help · ?', 'Lists the commands.'],
        ['bye · quit · exit', 'Ends the session («221 Goodbye.») and leaves.'],
      ]),
      tip('In a script', 'With -n, ftp reads the commands from its input: `printf \'user ana ana1\\nput informe.txt\\nbye\\n\' | ftp -n 192.168.1.10`. The password is written in the script: to automate, sftp with a key pair is better.'),
      h('ftp.exe on Windows'),
      p('Every Windows brings its client: `ftp` at the Command Prompt, nothing to install. The commands are the same (no chmod, nlist, cdup or passive), but it asks «User (server:(none)):», starts in **ASCII** mode (type `binary` before transferring anything but text) and uses active mode («200 PORT command successful. Consider using PASV.»).'),
      code('C:\\Users\\alumno>ftp 192.168.1.10\nConnected to 192.168.1.10.\n220 (vsFTPd 3.0.5)\n200 Always in UTF8 mode.\nUser (192.168.1.10:(none)): ana\n331 Please specify the password.\nPassword:\n230 Login successful.\nftp> get horario.txt\n200 PORT command successful. Consider using PASV.\n150 Opening ASCII mode data connection for horario.txt (23 bytes).\n226 Transfer complete.\nftp: 23 bytes received in 0.00Seconds 23.00Kbytes/sec.\nftp> quit\n221 Goodbye.'),
      table(['ftp.exe option', 'Effect'], [
        ['ftp [SERVER]', 'Connects and asks for the user and the password; without a server, it waits at ftp> (use open).'],
        ['-s:FILE', 'Runs the commands of a text file, one per line (the user and the password too, unless -n).'],
        ['-n · -i · -A', 'No automatic login · no questions in mget/mput · logs in as anonymous.'],
      ]),
      h('Other clients'),
      list(
        'The PC\'s **Files (FTP/SFTP)** app (like FileZilla): Protocol FTP and port 21; its log shows each command (USER, PASS ****, LIST, RETR, STOR…) and its reply.',
        '**mc**: Left/Right › FTP link opens an `ftp://user@server/…` panel; F5 and F6 copy and move between that panel and the device\'s.',
      ),
      h('FTP, SFTP and FTPS'),
      table(['', 'FTP', 'SFTP', 'FTPS'], [
        ['What it is', 'Classic FTP', 'An SSH subsystem (another protocol)', 'FTP inside TLS (AUTH TLS)'],
        ['Port', 'TCP 21', 'TCP 22 (SSH\'s)', 'TCP 21 (explicit) or 990 (implicit)'],
        ['Password and data', 'In clear text', 'Encrypted', 'Encrypted'],
        ['Server on Ubuntu', 'vsftpd', 'openssh-server (sshd)', 'vsftpd with ssl_enable=YES and a certificate'],
        ['Clients', 'ftp, ftp.exe, Files, mc', 'sftp, scp, Files, mc', 'FileZilla, lftp… (neither ftp nor ftp.exe speak it)'],
      ]),
      check('Check it', 'On the server, `journalctl -u vsftpd` shows each login: «[ana] OK LOGIN: Client "::ffff:192.168.1.11"» or «FAIL LOGIN». And in Simulation, the FTP filter shows each session\'s PASS: the reason not to use FTP outside a trusted network.'),
      exercise('An FTP for the class', 'Install vsftpd on a server, let users upload files, and upload one from a GNU/Linux PC with ftp and another from a Windows PC with ftp.exe.', 'On the server: `sudo apt install vsftpd`, `sudo sed -i \'s/^#write_enable=YES/write_enable=YES/\' /etc/vsftpd.conf`, `sudo systemctl restart vsftpd`. On the GNU/Linux PC: `sudo apt install tnftp`, `ftp IP`, user and password, `put file`, `bye`. On Windows: `ftp IP`, `binary`, `put file`, `quit`.'),
    ],
  },
];
