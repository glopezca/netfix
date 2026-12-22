/** Documentación (0.128.0): FTP con vsftpd, sus clientes (ftp de Ubuntu, ftp.exe de Windows, la app Archivos y mc) y sus órdenes. */
import type { DocPage } from './types.ts';
import { check, code, exercise, h, list, note, p, table, term, tip, warn } from './types.ts';

const MD = 'https://github.com/glopezca/netfix/blob/main/';

export const FTP_DOCS: readonly DocPage[] = [
  {
    id: 'srv-ftp',
    title: 'FTP: vsftpd y el cliente ftp',
    summary: 'El servidor FTP vsftpd (instalación, /etc/vsftpd.conf, anónimos, chroot), el cliente ftp de Ubuntu (tnftp) y ftp.exe de Windows con todas sus órdenes, y en qué se diferencian FTP, SFTP y FTPS.',
    markdownBase: MD,
    blocks: [
      p('**FTP** (File Transfer Protocol, RFC 959) es el protocolo clásico para subir y bajar ficheros: el cliente abre una conexión de **control** al puerto **TCP 21**, se identifica con `USER` y `PASS` y envía órdenes (`LIST`, `RETR`, `STOR`…); cada respuesta empieza por un código de tres cifras (220 bienvenida, 230 sesión iniciada, 226 transferencia completa, 530 sin sesión, 550 no permitido). **Todo viaja en claro**, la contraseña también: en Simulación, el filtro FTP muestra el paquete con USER y PASS.'),
      note('En Netfix los datos de cada fichero viajan por la misma conexión de control: no hay conexión de datos aparte (puerto 20 o modo pasivo). Los clientes escriben igualmente sus líneas «229 Entering Extended Passive Mode» o «200 PORT command successful», como los reales.'),
      h('El servidor: vsftpd'),
      table(['Dónde', 'Qué hacer'], [
        ['Terminal del servidor', '`sudo apt install vsftpd`: instala el paquete (y ssl-cert), crea /srv/ftp y arranca la unidad **vsftpd**, que escucha en TCP 21. `systemctl status vsftpd`, `systemctl restart vsftpd` y `journalctl -u vsftpd` como cualquier servicio.'],
        ['/etc/vsftpd.conf', 'La configuración de Ubuntu, con sus comentarios. Se lee al arrancar o reiniciar: tras editarla, `sudo systemctl restart vsftpd`.'],
        ['/etc/ftpusers', 'Usuarios que **nunca** pueden entrar por FTP (root, daemon, bin…), aunque den bien la contraseña.'],
      ]),
      table(['Directiva de /etc/vsftpd.conf', 'Efecto (valor de Ubuntu)'], [
        ['local_enable=YES', 'Los usuarios del sistema entran con su contraseña y empiezan en su carpeta personal.'],
        ['write_enable=YES', 'Permite subir, crear carpetas, renombrar y borrar. En Ubuntu viene comentada (`#write_enable=YES`): sin ella, «550 Permission denied.».'],
        ['anonymous_enable=YES', 'Acceso anónimo (usuario `anonymous` o `ftp`, cualquier contraseña), encerrado en /srv/ftp y como el usuario nobody. NO por defecto.'],
        ['anon_upload_enable · anon_mkdir_write_enable', 'Los anónimos pueden subir o crear carpetas (además hace falta write_enable y permisos en la carpeta).'],
        ['chroot_local_user=YES', 'Encierra a cada usuario en su carpeta personal: su `/` es su home. vsftpd 3 se niega si esa carpeta es escribible por él («500 OOPS: vsftpd: refusing to run with writable root inside chroot()»); `allow_writeable_chroot=YES` lo permite.'],
        ['ftpd_banner=TEXTO', 'Lo que el servidor dice al conectar, tras el 220.'],
        ['ssl_enable=YES', 'FTP con TLS (FTPS). El vsftpd de Netfix está compilado sin SSL: no arranca y el journal dice «500 OOPS: SSL: ssl_enable is set but SSL support not compiled in». Una extensión de Netfix puede añadirlo.'],
      ]),
      warn('Si no arranca', 'Una línea mal escrita deja la unidad en failed con el error de vsftpd en el journal: «unrecognised variable in config file: …», «bad bool value in config file for: …» (usa YES o NO), o listen y listen_ipv6 a la vez. Corrige la línea y `sudo systemctl restart vsftpd`.'),
      h('El cliente ftp en GNU/Linux'),
      p('Ubuntu no trae cliente FTP: `ftp` responde «Command \'ftp\' not found, but can be installed with: sudo apt install tnftp». Se instala con `sudo apt install tnftp` (o `sudo apt install ftp`, el paquete de transición que lo trae) o, sin red, con la casilla **tnftp** de la pestaña Configuración del equipo (Paquetes).'),
      term('shell', 'alumno@pc1:~$ ftp 192.168.1.10\nConnected to 192.168.1.10.\n220 (vsFTPd 3.0.5)\nName (192.168.1.10:alumno): ana\n331 Please specify the password.\nPassword:\n230 Login successful.\nRemote system type is UNIX.\nUsing binary mode to transfer files.\nftp> put informe.txt\nlocal: informe.txt remote: informe.txt\n229 Entering Extended Passive Mode (|||40000|)\n150 Ok to send data.\n226 Transfer complete.\n8 bytes sent in 00:00 (3.91 KiB/s)\nftp> bye\n221 Goodbye.'),
      table(['Opción de ftp', 'Efecto'], [
        ['ftp SERVIDOR [PUERTO]', 'Conecta y pregunta el usuario (Intro: el tuyo) y la contraseña (no se ve al escribirla).'],
        ['ftp USUARIO@SERVIDOR', 'Conecta como ese usuario: solo pide la contraseña.'],
        ['-n', 'No inicia sesión al conectar: se hace después con `user USUARIO CONTRASEÑA` (útil en scripts).'],
        ['-i', 'mget y mput no preguntan por cada fichero.'],
        ['-A · -p', 'Modo activo · pasivo (el de siempre).'],
      ]),
      h('Órdenes de ftp (ftp>)'),
      p('Se pueden abreviar mientras no sean ambiguas (`by` es bye). Las rutas remotas son relativas a la carpeta del servidor en la que estás; las locales, a la carpeta local (lcd).'),
      table(['Orden', 'Qué hace'], [
        ['open SERVIDOR [PUERTO] · close (disconnect)', 'Conecta con otro servidor · cierra la conexión sin salir de ftp.'],
        ['user USUARIO [CONTRASEÑA]', 'Inicia sesión (de nuevo) con ese usuario; si falta la contraseña, la pide.'],
        ['ls [RUTA] · dir [RUTA]', 'Lista en formato largo (permisos, dueño, tamaño, fecha); `ls -a` incluye los ocultos. En Windows, ls da solo los nombres.'],
        ['nlist [RUTA]', 'Solo los nombres.'],
        ['pwd · cd CARPETA · cdup', 'Carpeta actual del servidor («257 "/home/ana" is the current directory») · cambiar («250 Directory successfully changed.») · subir un nivel.'],
        ['lcd [CARPETA]', 'Cambia la carpeta **local** (sin carpeta: tu home) y la muestra («Local directory now: …»).'],
        ['get REMOTO [LOCAL] (recv)', 'Descarga un fichero a la carpeta local, con otro nombre si se indica.'],
        ['put LOCAL [REMOTO] (send)', 'Sube un fichero. Si el servidor no lo permite: «550 Permission denied.».'],
        ['mget PATRÓN… · mput PATRÓN…', 'Varios ficheros (`mget *.txt`): pregunta por cada uno (y sí, n no, a todos, q parar) salvo con `prompt` o `ftp -i`.'],
        ['mkdir · rmdir · delete FICHERO', 'Crea o borra una carpeta (vacía) · borra un fichero.'],
        ['rename DE A', 'Renombra o mueve («350 Ready for RNTO.» y «250 Rename successful.»).'],
        ['chmod MODO FICHERO', 'Permisos en octal (SITE CHMOD), como `chmod 640 notas.txt`.'],
        ['binary · ascii · type', 'Tipo de transferencia (binario por defecto en tnftp; ASCII en Windows) · cuál está activo.'],
        ['passive · prompt', 'Activa o desactiva el modo pasivo · las preguntas de mget y mput.'],
        ['help · ?', 'Lista las órdenes.'],
        ['bye · quit · exit', 'Cierra la sesión («221 Goodbye.») y sale.'],
      ]),
      tip('En un script', 'Con -n, ftp lee las órdenes de la entrada: `printf \'user ana ana1\\nput informe.txt\\nbye\\n\' | ftp -n 192.168.1.10`. La contraseña queda escrita en el script: para automatizar es mejor sftp con un par de claves.'),
      h('ftp.exe en Windows'),
      p('Todo Windows trae su cliente: `ftp` en el Símbolo del sistema, sin instalar nada. Las órdenes son las mismas (sin chmod, nlist, cdup ni passive), pero pregunta «User (servidor:(none)):», empieza en modo **ASCII** (escribe `binary` antes de transferir algo que no sea texto) y usa modo activo («200 PORT command successful. Consider using PASV.»).'),
      code('C:\\Users\\alumno>ftp 192.168.1.10\nConnected to 192.168.1.10.\n220 (vsFTPd 3.0.5)\n200 Always in UTF8 mode.\nUser (192.168.1.10:(none)): ana\n331 Please specify the password.\nPassword:\n230 Login successful.\nftp> get horario.txt\n200 PORT command successful. Consider using PASV.\n150 Opening ASCII mode data connection for horario.txt (23 bytes).\n226 Transfer complete.\nftp: 23 bytes received in 0.00Seconds 23.00Kbytes/sec.\nftp> quit\n221 Goodbye.'),
      table(['Opción de ftp.exe', 'Efecto'], [
        ['ftp [SERVIDOR]', 'Conecta y pregunta el usuario y la contraseña; sin servidor, queda en ftp> (usa open).'],
        ['-s:FICHERO', 'Ejecuta las órdenes de un fichero de texto, una por línea (el usuario y la contraseña también, si no se usa -n).'],
        ['-n · -i · -A', 'Sin inicio de sesión automático · sin preguntas en mget/mput · entra como anonymous.'],
      ]),
      h('Otros clientes'),
      list(
        'La app **Archivos (FTP/SFTP)** del PC (como FileZilla): Protocolo FTP y puerto 21; su registro muestra cada orden (USER, PASS ****, LIST, RETR, STOR…) y su respuesta.',
        '**mc**: Izquierdo/Derecho › conexión por FTP abre un panel `ftp://usuario@servidor/…`; F5 y F6 copian y mueven entre ese panel y el del equipo.',
      ),
      h('FTP, SFTP y FTPS'),
      table(['', 'FTP', 'SFTP', 'FTPS'], [
        ['Qué es', 'FTP clásico', 'Un subsistema de SSH (otro protocolo)', 'FTP dentro de TLS (AUTH TLS)'],
        ['Puerto', 'TCP 21', 'TCP 22 (el de SSH)', 'TCP 21 (explícito) o 990 (implícito)'],
        ['Contraseña y datos', 'En claro', 'Cifrados', 'Cifrados'],
        ['Servidor en Ubuntu', 'vsftpd', 'openssh-server (sshd)', 'vsftpd con ssl_enable=YES y un certificado'],
        ['Clientes', 'ftp, ftp.exe, Archivos, mc', 'sftp, scp, Archivos, mc', 'FileZilla, lftp… (ni ftp ni ftp.exe lo hablan)'],
      ]),
      check('Compruébalo', 'En el servidor, `journalctl -u vsftpd` muestra cada inicio de sesión: «[ana] OK LOGIN: Client "::ffff:192.168.1.11"» o «FAIL LOGIN». Y en Simulación, el filtro FTP enseña el PASS de cada sesión: la razón para no usar FTP fuera de una red de confianza.'),
      exercise('Un FTP para la clase', 'Instala vsftpd en un servidor, deja que los usuarios suban ficheros y sube uno desde un PC GNU/Linux con ftp y otro desde un PC Windows con ftp.exe.', 'En el servidor: `sudo apt install vsftpd`, `sudo sed -i \'s/^#write_enable=YES/write_enable=YES/\' /etc/vsftpd.conf`, `sudo systemctl restart vsftpd`. En el PC GNU/Linux: `sudo apt install tnftp`, `ftp IP`, usuario y contraseña, `put fichero`, `bye`. En Windows: `ftp IP`, `binary`, `put fichero`, `quit`.'),
    ],
  },
];
