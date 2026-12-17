/**
 * The apache2-doc package (apt-defaults.ts, apt-scripts.ts): Apache's manual in /usr/share/doc/apache2-doc/manual and
 * conf-available/apache2-doc.conf, which aliases it at /manual (enabled on install, as Ubuntu's postinst does). A short
 * manual, in English as Ubuntu ships it: the directives this Apache understands and how-tos for what labs ask.
 */
export const MANUAL_DIR = '/usr/share/doc/apache2-doc/manual';
export const DOC_CONF = 'apache2-doc';

export const DOC_CONF_TEXT = `Alias /manual ${MANUAL_DIR}/

<Directory "${MANUAL_DIR}/">
    Options Indexes FollowSymlinks
    AllowOverride None
    Require all granted
    AddDefaultCharset off
</Directory>
`;

const page = (title: string, body: string): string => `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${title} - Apache HTTP Server Version 2.4</title></head>
<body>
<p><a href="/manual/">Apache HTTP Server Version 2.4 Documentation</a></p>
<h1>${title}</h1>
${body}
</body>
</html>
`;

const DIRECTIVES: readonly (readonly [string, string, string])[] = [
  ['AccessFileName', 'core', 'Name of the distributed configuration file (.htaccess)'],
  ['Alias', 'mod_alias', 'Maps URLs to filesystem locations'],
  ['AliasMatch', 'mod_alias', 'Maps URLs to filesystem locations using regular expressions'],
  ['Allow', 'mod_access_compat', 'Controls which hosts can access an area of the server (2.2 syntax)'],
  ['AllowOverride', 'core', 'Types of directives that are allowed in .htaccess files'],
  ['AuthName', 'mod_authn_core', 'Authorization realm for use in HTTP authentication'],
  ['AuthType', 'mod_authn_core', 'Type of user authentication (Basic)'],
  ['AuthUserFile', 'mod_authn_file', 'Text file containing users and passwords for authentication (htpasswd)'],
  ['CustomLog', 'mod_log_config', 'Sets filename and format of the access log'],
  ['Define', 'core', 'Defines a variable'],
  ['Deny', 'mod_access_compat', 'Controls which hosts are denied access to the server (2.2 syntax)'],
  ['DirectoryIndex', 'mod_dir', 'List of resources to look for when the client requests a directory'],
  ['DocumentRoot', 'core', 'Directory that forms the main document tree visible from the web'],
  ['ErrorDocument', 'core', 'What the server will return to the client in case of an error'],
  ['ErrorLog', 'core', 'Location where the server will log errors'],
  ['Include', 'core', 'Includes other configuration files from within the server configuration files'],
  ['IncludeOptional', 'core', 'Includes other configuration files, ignoring those that do not exist'],
  ['Listen', 'mpm_common', 'IP addresses and ports that the server listens to'],
  ['LoadModule', 'mod_so', 'Links in the object file or library, and adds to the list of active modules'],
  ['LogFormat', 'mod_log_config', 'Describes a format for use in a log file'],
  ['LogLevel', 'core', 'Controls the verbosity of the ErrorLog'],
  ['Options', 'core', 'Configures what features are available in a particular directory (Indexes, FollowSymLinks…)'],
  ['Redirect', 'mod_alias', 'Sends an external redirect asking the client to fetch a different URL'],
  ['RedirectMatch', 'mod_alias', 'Sends an external redirect based on a regular expression match of the current URL'],
  ['RedirectPermanent', 'mod_alias', 'Sends a permanent (301) external redirect'],
  ['RedirectTemp', 'mod_alias', 'Sends a temporary (302) external redirect'],
  ['Require', 'mod_authz_core', 'Tests whether an authenticated user is authorized by an authorization provider'],
  ['RewriteBase', 'mod_rewrite', 'Sets the base URL for per-directory rewrites'],
  ['RewriteCond', 'mod_rewrite', 'Defines a condition under which rewriting will take place'],
  ['RewriteEngine', 'mod_rewrite', 'Enables or disables runtime rewriting engine'],
  ['RewriteMap', 'mod_rewrite', 'Defines a mapping function for key-lookup'],
  ['RewriteOptions', 'mod_rewrite', 'Sets some special options for the rewrite engine (Inherit, InheritBefore)'],
  ['RewriteRule', 'mod_rewrite', 'Defines rules for the rewriting engine'],
  ['ServerAdmin', 'core', 'Email address that the server includes in error messages sent to the client'],
  ['ServerAlias', 'core', 'Alternate names for a host used when matching requests to name-virtual hosts'],
  ['ServerName', 'core', 'Hostname and port that the server uses to identify itself'],
  ['ServerSignature', 'core', 'Configures the footer on server-generated documents'],
  ['ServerTokens', 'core', 'Configures the Server HTTP response header'],
  ['TransferLog', 'mod_log_config', 'Specifies location of a log file'],
  ['UserDir', 'mod_userdir', 'Location of the user-specific directories (public_html)'],
];

const SECTIONS = '<code>&lt;VirtualHost&gt;</code>, <code>&lt;Directory&gt;</code>, <code>&lt;DirectoryMatch&gt;</code>, <code>&lt;Files&gt;</code>, <code>&lt;FilesMatch&gt;</code>, <code>&lt;Location&gt;</code>, <code>&lt;LocationMatch&gt;</code>, <code>&lt;IfModule&gt;</code>, <code>&lt;IfDefine&gt;</code>';

const INDEX = page('Apache HTTP Server Version 2.4 Documentation', `<p>This is the documentation of the Apache HTTP Server
as the <code>apache2-doc</code> package installs it. On Ubuntu the configuration lives in <code>/etc/apache2</code>; how it
is split into files is described in <code>/usr/doc/apache2/README.md</code>.</p>
<ul>
<li><a href="directives.html">Directive Quick Reference</a></li>
<li><a href="vhosts.html">Virtual Hosts</a></li>
<li><a href="htaccess.html">.htaccess files</a></li>
<li><a href="rewrite.html">URL Rewriting with mod_rewrite</a></li>
<li><a href="auth.html">Authentication and Authorization</a></li>
</ul>`);

const QUICK = page('Directive Quick Reference', `<p>Sections: ${SECTIONS}.</p>
<table>
<thead><tr><th>Directive</th><th>Module</th><th>Description</th></tr></thead>
<tbody>
${DIRECTIVES.map(([d, m, text]) => `<tr><td><code>${d}</code></td><td>${m}</td><td>${text}</td></tr>`).join('\n')}
</tbody>
</table>`);

const VHOSTS = page('Name-based Virtual Hosts', `<p>One server can answer for several names: Apache picks the
<code>&lt;VirtualHost&gt;</code> whose <code>ServerName</code> or <code>ServerAlias</code> matches the request's
<code>Host:</code> header; the first one of the address is the default.</p>
<pre>&lt;VirtualHost *:80&gt;
    ServerName www.example.lab
    ServerAlias example.lab
    DocumentRoot /var/www/example
    ErrorLog \${APACHE_LOG_DIR}/example-error.log
    CustomLog \${APACHE_LOG_DIR}/example-access.log combined
&lt;/VirtualHost&gt;</pre>
<p>Save it as <code>/etc/apache2/sites-available/example.conf</code>, then:</p>
<pre>sudo a2ensite example
sudo apache2ctl configtest
sudo systemctl reload apache2</pre>
<p>The name must resolve to the server (DNS or <code>/etc/hosts</code>) for a browser to send it.</p>`);

const HTACCESS = page('.htaccess files', `<p>A <code>.htaccess</code> file holds directives for its directory and
those below it, read on every request: no reload is needed. Apache only reads it where
<code>AllowOverride</code> allows it (<code>None</code> by default under <code>/var/www</code> on Ubuntu):</p>
<pre>&lt;Directory /var/www/html&gt;
    AllowOverride All
&lt;/Directory&gt;</pre>
<p>Which directives each class allows: <code>AuthConfig</code> (AuthType, AuthName, AuthUserFile, Require),
<code>FileInfo</code> (ErrorDocument, Redirect, Rewrite*), <code>Indexes</code> (DirectoryIndex), <code>Limit</code>
(Allow, Deny, Order) and <code>Options</code>. A directive that is not allowed answers 500 Internal Server Error and
the reason goes to the error log.</p>`);

const REWRITE = page('URL Rewriting with mod_rewrite', `<p>Enable the module first: <code>sudo a2enmod rewrite</code>
and <code>sudo systemctl restart apache2</code>.</p>
<pre>RewriteEngine On
# everything but existing files and folders goes to index.php
RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule ^(.*)$ index.php?page=$1 [L,QSA]

# a permanent redirect
RewriteRule ^old\\.html$ /new.html [R=301,L]</pre>
<p>In a <code>.htaccess</code> file the pattern is matched against the path without the directory's prefix;
<code>RewriteBase</code> sets the URL that relative substitutions are added to. <code>RewriteOptions Inherit</code>
appends the parent's rules after the directory's own; <code>InheritBefore</code> puts them first.</p>`);

const AUTH = page('Authentication and Authorization', `<p>Basic authentication with a password file:</p>
<pre>sudo htpasswd -c /etc/apache2/.htpasswd alice

&lt;Directory /var/www/html/private&gt;
    AuthType Basic
    AuthName "Restricted"
    AuthUserFile /etc/apache2/.htpasswd
    Require valid-user
&lt;/Directory&gt;</pre>
<p>By address: <code>Require ip 192.168.1</code>, <code>Require host example.lab</code>,
<code>Require all denied</code>; several <code>Require</code> lines inside <code>&lt;RequireAll&gt;</code> must all
match. The 2.2 directives <code>Order</code>, <code>Allow</code> and <code>Deny</code> still work through
mod_access_compat.</p>`);

/** The package's files, by path. */
export function manualFiles(): ReadonlyMap<string, string> {
  return new Map([
    [`/etc/apache2/conf-available/${DOC_CONF}.conf`, DOC_CONF_TEXT],
    ...Object.entries({ 'index.html': INDEX, 'directives.html': QUICK, 'vhosts.html': VHOSTS, 'htaccess.html': HTACCESS, 'rewrite.html': REWRITE, 'auth.html': AUTH })
      .map(([name, html]): [string, string] => [`${MANUAL_DIR}/${name}`, html]),
  ]);
}
