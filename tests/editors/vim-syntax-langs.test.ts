/**
 * 0.124.0: vim's colours for CSS, the usual programming languages, XML, YAML and Markdown, and for the system files
 * and logs Netfix's services read (apt, fstab, passwd, hosts, resolv.conf, nsswitch, services, ssh_config, smb.conf,
 * systemd, interfaces, Apache's logs); and the filetype each path gets.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectFiletype, filetypeOf, highlight, isFiletype } from '../../src/editors/vim-syntax.ts';
import type { SynSpan } from '../../src/editors/vim-syntax.ts';

const groups = (line: readonly SynSpan[]): string[] => line.filter((s) => s.group).map((s) => `${s.group}:${s.text}`);
/** Every line of `text` keeps its characters, and the listed spans are among its groups. */
function paints(ft: string, text: string, expected: readonly (readonly string[])[]): void {
  const lines = highlight(text, ft);
  assert.deepEqual(lines.map((l) => l.map((s) => s.text).join('')), text.split('\n'), `${ft}: every character kept`);
  expected.forEach((want, i) => {
    const got = groups(lines[i] ?? []);
    for (const w of want) assert.ok(got.includes(w), `${ft} line ${i + 1}: ${w} not in ${JSON.stringify(got)}`);
  });
}

test('the filetype of a program comes from its extension or its #! line', () => {
  const paths = ['/home/a/x.css', '/home/a/main.py', '/home/a/a.c', '/home/a/a.hpp', '/home/a/App.java', '/home/a/P.cs', '/home/a/m.go', '/home/a/l.rs',
    '/home/a/a.ts', '/home/a/b.rb', '/home/a/q.sql', '/home/a/k.kt', '/home/a/s.swift', '/home/a/f.xml', '/etc/netplan/50-cloud-init.yaml', '/home/a/README.md'];
  assert.deepEqual(paths.map(filetypeOf), ['css', 'python', 'c', 'cpp', 'java', 'cs', 'go', 'rust', 'typescript', 'ruby', 'sql', 'kotlin', 'swift', 'xml', 'yaml', 'markdown']);
  assert.equal(detectFiletype('/usr/local/bin/tool', '#!/usr/bin/env python3\nprint(1)'), 'python');
  assert.equal(detectFiletype('/usr/local/bin/tool', '#!/usr/bin/ruby\n'), 'ruby');
  assert.equal(detectFiletype('/usr/local/bin/tool', '#!/usr/bin/env node\n'), 'javascript');
  assert.equal(isFiletype('constructor'), false, 'Object.prototype is not a filetype');
});

test('the filetype of the system files Netfix\'s services read', () => {
  const paths = ['/etc/apt/sources.list', '/etc/apt/sources.list.d/ubuntu.sources', '/etc/fstab', '/etc/passwd', '/etc/shadow', '/etc/group', '/etc/hosts',
    '/etc/resolv.conf', '/etc/nsswitch.conf', '/etc/services', '/etc/ssh/ssh_config', '/etc/samba/smb.conf', '/etc/systemd/resolved.conf',
    '/etc/systemd/system/multi-user.target.wants/apache2.service', '/etc/network/interfaces', '/etc/default/isc-dhcp-relay', '/etc/init.d/apache2',
    '/etc/os-release', '/etc/avahi/avahi-daemon.conf', '/var/log/apache2/access.log', '/var/log/apache2/error.log', '/var/log/syslog'];
  assert.deepEqual(paths.map(filetypeOf), ['debsources', 'deb822sources', 'fstab', 'passwd', 'passwd', 'group', 'hosts', 'resolv', 'nsswitch', 'services',
    'sshconfig', 'samba', 'systemd', 'systemd', 'interfaces', 'sh', 'sh', 'sh', 'dosini', 'httplog', 'httplog', 'messages']);
});

test('CSS: selectors, @rules, properties, colours, units and nested blocks; HTML\'s <style> holds CSS', () => {
  paints('css', '@media (max-width: 600px) {\n  .menu > a:hover, #top { color: #fff; margin: 0 1.5em !important; }\n}\n/* fin */', [
    ['PreProc:@media', 'Statement:max-width', 'Number:600px'],
    ['Identifier:.menu', 'Type:color', 'Constant:#fff', 'Type:margin', 'Number:1.5em', 'Special:!important'],
    [], ['Comment:/* fin */'],
  ]);
  paints('html', '<style>\nbody { font-family: "Ubuntu"; }\n</style>', [['Statement:<style>'], ['Statement:body', 'Type:font-family', 'String:"Ubuntu"'], ['Statement:</style>']]);
});

test('Python: keywords, imports, decorators, literals, builtins, strings over lines', () => {
  paints('python', 'import os\n@app.route("/")\ndef f(x=None):\n    """Doc\n    more"""\n    return len(x) # n', [
    ['PreProc:import'], ['PreProc:@app.route', 'String:"/"'], ['Statement:def', 'Constant:None'], ['String:"""Doc'], ['String:    more"""'],
    ['Statement:return', 'Identifier:len', 'Comment:# n'],
  ]);
});

test('C, C++, Java, C#, Go, Rust, Kotlin, Swift: the family of C', () => {
  paints('c', '#include <stdio.h>\nint main(void) { return 0x1F; } // c', [['PreProc:#include', 'String:<stdio.h>'], ['Type:int', 'Statement:return', 'Number:0x1F', 'Comment:// c']]);
  paints('cpp', 'std::vector<int> v; auto p = nullptr;', [['Type:std', 'Type:vector', 'Type:int', 'Type:auto', 'Constant:nullptr']]);
  paints('java', '@Override public String s() { return null; }', [['PreProc:@Override', 'Type:public', 'Type:String', 'Statement:return', 'Constant:null']]);
  paints('cs', 'var s = @"C:\\dir"; if (x is null) {}', [['Type:var', 'String:@"C:\\dir"', 'Statement:if', 'Statement:is', 'Constant:null']]);
  paints('go', 'func main() { s := `a\nb`; var e error = nil }', [['Statement:func', 'String:`a'], ['String:b`', 'Statement:var', 'Type:error', 'Constant:nil']]);
  paints('rust', "#[derive(Debug)]\nfn f<'a>(s: &'a str) -> Option<u8> { println!(\"{}\", 'c'); None }", [['PreProc:#[derive(Debug)]'],
    ['Statement:fn', "Special:'a", 'Type:str', 'Type:Option', 'Type:u8', 'PreProc:println!', "String:'c'", 'Constant:None']]);
  paints('kotlin', 'val n: Int = 10L', [['Statement:val', 'Type:Int', 'Number:10L']]);
  paints('swift', 'guard let x = y else { return nil }', [['Statement:guard', 'Statement:let', 'Statement:return', 'Constant:nil']]);
});

test('TypeScript, Ruby, SQL', () => {
  paints('typescript', 'interface A { n: number }\nconst t = `x\ny`;', [['Statement:interface', 'Type:number'], ['Identifier:const', 'String:`x'], ['String:y`']]);
  paints('ruby', 'require "json"\ndef hi(n) = puts :ok, @name, nil', [['PreProc:require', 'String:"json"'], ['Statement:def', 'Statement:puts', 'Constant::ok', 'Identifier:@name', 'Constant:nil']]);
  paints('sql', 'SELECT name FROM users WHERE id = 1 AND email IS NOT NULL; -- c', [['Statement:SELECT', 'Statement:FROM', 'Statement:WHERE', 'Number:1', 'Constant:NULL', 'Comment:-- c']]);
});

test('XML, YAML, Markdown', () => {
  paints('xml', '<?xml version="1.0"?>\n<a href="x">&amp;<![CDATA[ <b> ]]></a>', [['PreProc:<?xml version="1.0"?>'], ['Statement:<a', 'Type:href', 'String:"x"', 'Special:&amp;<![CDATA[', 'String: <b> ', 'Special:]]>']]);
  paints('yaml', 'network:\n  ethernets:\n    eth0: {dhcp4: true}\n    addresses: [192.168.1.10/24] # ip', [['Identifier:network'], ['Identifier:ethernets'], ['Identifier:eth0', 'Identifier:dhcp4', 'Constant:true'],
    ['Identifier:addresses', 'Number:192.168.1.10/24', 'Comment:# ip']]);
  paints('markdown', '# Título\n- uno `code`\n```sh\nls -la\n```', [['PreProc:# Título'], ['Statement:-', 'String:`code`'], ['Special:```sh'], ['String:ls -la'], ['Special:```']]);
});

test('apt, fstab, passwd, hosts, resolv.conf, nsswitch, services, ssh_config, smb.conf, systemd, interfaces', () => {
  paints('debsources', 'deb [arch=amd64] http://archive.ubuntu.com/ubuntu noble main universe', [['Statement:deb', 'Special:[arch=amd64]', 'Constant:http://archive.ubuntu.com/ubuntu', 'Type:main', 'Type:universe']]);
  paints('deb822sources', 'Types: deb\nURIs: http://archive.ubuntu.com/ubuntu', [['Statement:Types', 'Type:deb'], ['Statement:URIs', 'Constant:http://archive.ubuntu.com/ubuntu']]);
  paints('fstab', 'UUID=1234-ab / ext4 errors=remount-ro,noatime 0 1', [['Constant:UUID=1234-ab', 'Type:ext4', 'Statement:errors=remount-ro', 'Statement:noatime', 'Number:0', 'Number:1']]);
  paints('passwd', 'www-data:x:33:33:www-data:/var/www:/usr/sbin/nologin', [['Identifier:www-data', 'Number:33', 'Constant:/var/www', 'Constant:/usr/sbin/nologin']]);
  paints('hosts', '127.0.0.1 localhost\n::1 ip6-localhost', [['Constant:127.0.0.1'], ['Constant:::1']]);
  paints('resolv', 'nameserver 127.0.0.53\nsearch aula.lab', [['Statement:nameserver', 'Constant:127.0.0.53'], ['Statement:search']]);
  paints('nsswitch', 'hosts: files mdns4_minimal [NOTFOUND=return] dns', [['Statement:hosts', 'Type:files', 'Type:mdns4_minimal', 'Special:[NOTFOUND=return]', 'Type:dns']]);
  paints('services', 'ssh 22/tcp # SSH', [['Identifier:ssh', 'Number:22/tcp', 'Comment:# SSH']]);
  paints('sshconfig', 'Host srv\n  IdentityFile ~/.ssh/id_ed25519', [['Type:Host'], ['Statement:IdentityFile']]);
  paints('samba', '[global]\n   workgroup = AULA\n   guest ok = yes ; c', [['Statement:[global]'], ['Identifier:workgroup '], ['Identifier:guest ok ', 'Constant:yes', 'Comment:; c']]);
  paints('systemd', '[Service]\nExecStart=/usr/sbin/apachectl start\nRestart=on-failure', [['Statement:[Service]'], ['Identifier:ExecStart'], ['Identifier:Restart']]);
  paints('interfaces', 'auto eth0\niface eth0 inet static\n  address 192.168.1.10/24', [['Statement:auto'], ['Statement:iface', 'Type:inet', 'Type:static'], ['Identifier:address', 'Number:192.168.1.10/24']]);
});

test('Apache\'s logs: error levels, modules, clients, dates, AH codes; requests, statuses', () => {
  paints('httplog', "[Sun Dec 20 10:00:00.123456 2026] [proxy_fcgi:error] [pid 120] [client 10.0.0.5:51000] AH01071: Got error 'PHP'\n"
    + '10.0.0.5 - - [20/Dec/2026:10:00:00 +0100] "GET /chat.php HTTP/1.1" 404 196 "-" "curl/8.5"', [
    ['Type:[Sun Dec 20 10:00:00.123456 2026]', 'Error:[proxy_fcgi:error]', 'Identifier:[pid 120]', 'Identifier:[client 10.0.0.5:51000]', 'Special:AH01071'],
    ['Constant:10.0.0.5', 'Type:[20/Dec/2026:10:00:00 +0100]', 'String:"GET /chat.php HTTP/1.1"', 'Error:404'],
  ]);
});

test('0.125.0: Batch (dosbatch): comments, labels, variables, keywords; .bat and .cmd', () => {
  assert.deepEqual(['/x/a.bat', '/x/b.CMD'].map(filetypeOf), ['dosbatch', 'dosbatch']);
  paints('dosbatch', '@echo off\nREM saluda\n:inicio\nset /p NOMBRE=Nombre: \nif "%NOMBRE%"=="" goto inicio\necho Hola, %1 & exit /b 0 :: fin', [
    ['Special:@', 'Statement:echo', 'Statement:off'], ['Comment:REM saluda'], ['Statement::inicio'], ['Statement:set'],
    ['Statement:if', 'String:"%NOMBRE%"', 'Statement:goto'], ['Statement:echo', 'Identifier:%1', 'Statement:exit', 'Number:0'],
  ]);
});
