/** PC desktop apps: web browser and e-mail client. */
import { t } from '../i18n/t.ts';
import { el } from './dom.ts';
import { field, input, select, button, message, table } from './forms.ts';
import type { AfterChange } from './host-ip.ts';
import { livePanel } from './server-dhcp-dns.ts';
import { renderHtml } from './html-render.ts';
import { resolveLink } from '../web/url.ts';
import { imageDataUrl } from '../web/mime.ts';
import type { Pc } from '../devices/pc.ts';
import { BrowserEngine } from '../clients/browser.ts';
import type { BrowseResult, Navigation } from '../clients/browser.ts';
import { sendMailSteps, receiveMailSteps } from '../clients/mail-client.ts';
import { drive } from '../net/live-wait.ts';
import type { MailAccount } from '../clients/mail-client.ts';
import { formatIp } from '../core/ip.ts';
import { formatLeaseTime } from '../core/clock.ts';

const engines = new WeakMap<Pc, BrowserEngine>();

function engineFor(pc: Pc): BrowserEngine {
  const e = engines.get(pc) ?? new BrowserEngine(pc);
  engines.set(pc, e);
  return e;
}

/** HTTP Basic login box, like the browser's own dialog. */
function authBox(url: string, realm: string, failed: boolean, onLogin: (user: string, password: string) => void): HTMLElement {
  const user = input({ autocomplete: 'off', 'aria-label': t('pc.user') });
  const pass = input({ type: 'password', 'aria-label': t('pc.password') });
  const form = el('form', { class: 'browser-auth' },
    el('h2', {}, t('pc.signIn')),
    el('p', {}, t('pc.authAsk', { host: (url.replace(/^(?:https?|ftp):\/\//i, '').split('/')[0] ?? url).replace(/^[^@]*@/, ''), realm })),
    failed ? el('p', { class: 'form-msg error' }, t('pc.authFailed')) : null,
    field(t('pc.user'), user), field(t('pc.password'), pass), el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'btn' }, t('pc.signIn'))));
  form.addEventListener('submit', (e) => { e.preventDefault(); onLogin(user.value, pass.value); });
  return form;
}

export function browserApp(pc: Pc, app: AfterChange): HTMLElement {
  const engine = engineFor(pc);
  const history: string[] = [];
  const url = input({ value: pc.browserUrl || 'http://', 'aria-label': t('pc.url'), class: 'url-bar' });
  const status = el('p', { class: 'browser-status', role: 'status' });
  const view = el('div', { class: 'browser-view', 'aria-live': 'polite' }, el('p', { class: 'muted' }, t('pc.browserHint')));
  const show = (r: BrowseResult): void => {
    app.afterCommand();
    url.value = r.url;
    pc.browserUrl = r.url;
    if (history[history.length - 1] !== r.url) history.push(r.url);
    if (r.kind === 'error') {
      status.textContent = '';
      view.replaceChildren(el('h2', {}, t('pc.cantReach')), el('p', {}, r.message), el('p', { class: 'muted' }, r.code === 6 ? t('pc.checkDns') : t('pc.checkService')));
      return;
    }
    if (r.kind === 'auth') {
      status.textContent = /^ftp:/i.test(r.url) ? `530 Login incorrect · ${r.realm}` : `401 Unauthorized · ${r.realm}`;
      view.replaceChildren(authBox(r.url, r.realm, r.failed, (u, p) => { engine.remember(r.url, u, p); load(r.url); }));
      return;
    }
    const res = r.response;
    status.textContent = `${res.status} ${res.reason} · ${formatIp(r.ip)} · ${res.server}`;
    const picture = imageDataUrl(res.body, res.contentType);
    if (picture) { // an image opened by its URL: shown alone, as a browser does
      view.replaceChildren(el('img', { class: 'browser-image', src: picture, alt: r.url }));
      return;
    }
    const page = renderHtml(res.contentType.startsWith('text/html') ? res.body : `<pre>${res.body.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ?? c)}</pre>`, {
      link: (href) => go(resolveLink(r.url, href)),
      submit: (action, method, fields) => load(resolveLink(r.url, action || r.url), { method, form: fields, initiator: r.url }),
      image: (src) => image(r.url, src),
    });
    if (page.title) status.textContent += ` · ${page.title}`;
    view.replaceChildren(page.body);
  };
  // A network that reaches out of the page (0.92.0): the page comes when its replies do, «Cargando…» meanwhile.
  let latest = 0;
  const load = (target: string, nav?: Navigation): void => {
    status.textContent = t('pc.loading');
    if (!engine.live()) { show(engine.open(target, nav)); return; }
    const n = ++latest; // only the last navigation is shown, whichever reply comes first
    const failed = (): BrowseResult => ({ kind: 'error', url: target, code: 7, message: t('pc.checkService') });
    void engine.openLive(target, nav).catch(failed).then((r) => { if (n === latest) show(r); });
  };
  const go = (target: string): void => load(target.trim());
  /** An <img src>: an inline data:image, or a GET to the server (in its access log, as a real browser's). */
  const image = async (page: string, src: string): Promise<string | null> => {
    if (/^data:image\//i.test(src)) return src;
    const target = resolveLink(page, src);
    if (!/^https?:\/\//i.test(target)) return null;
    const nav = { initiator: page };
    const r = engine.live() ? await engine.openLive(target, nav) : engine.open(target, nav);
    return r.kind === 'page' && r.response.status === 200 ? imageDataUrl(r.response.body, r.response.contentType) : null;
  };
  const back = button('←', () => {
    history.pop();
    const prev = history.pop();
    if (prev) go(prev);
  }, 'btn btn-icon');
  back.setAttribute('aria-label', t('pc.back'));
  url.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(url.value); });
  return el('div', { class: 'pane browser' }, el('div', { class: 'browser-bar' }, back, url, button(t('pc.go'), () => go(url.value)), button('⟳', () => go(url.value), 'btn btn-icon')), status, view);
}

const BLANK: MailAccount = { name: '', address: '', incoming: '', outgoing: '', protocol: 'POP3', user: '', password: '' };

/** The mail account (collapsed once it is set up). */
function accountBox(pc: Pc, app: AfterChange): HTMLElement {
  const acc = pc.mailAccount ?? BLANK;
  const f = {
    name: input({ value: acc.name }), address: input({ value: acc.address, placeholder: 'ana@aula.lab' }),
    incoming: input({ value: acc.incoming, placeholder: t('mail.addrPlaceholder') }), outgoing: input({ value: acc.outgoing, placeholder: t('mail.addrPlaceholder') }),
    protocol: select([['POP3', t('mail.pop3')], ['IMAP', t('mail.imap')]], acc.protocol),
    user: input({ value: acc.user }), password: input({ value: acc.password, type: 'password' }),
  };
  const accMsg = message();
  const saveAccount = (): void => {
    const next: MailAccount = { name: f.name.value.trim(), address: f.address.value.trim(), incoming: f.incoming.value.trim(), outgoing: f.outgoing.value.trim(), protocol: f.protocol.value === 'IMAP' ? 'IMAP' : 'POP3', user: f.user.value.trim(), password: f.password.value };
    if (!/^[^@\s]+@[^@\s]+$/.test(next.address)) return accMsg.error(t('mail.badAddress'));
    if (!next.incoming || !next.outgoing || !next.user) return accMsg.error(t('mail.incomplete'));
    pc.mailAccount = next;
    app.afterCommand();
    accMsg.ok(t('mail.saved'));
  };
  return el('details', { class: 'account', open: !pc.mailAccount },
    el('summary', {}, pc.mailAccount ? t('mail.account', { address: pc.mailAccount.address, protocol: pc.mailAccount.protocol }) : t('mail.setup')),
    el('div', { class: 'grid3' }, field(t('mail.yourName'), f.name), field(t('mail.address'), f.address), field(t('mail.protocol'), f.protocol),
      field(t('mail.incoming'), f.incoming), field(t('mail.outgoing'), f.outgoing), field(t('pc.user'), f.user), field(t('pc.password'), f.password)),
    el('div', { class: 'actions' }, button(t('mail.saveAccount'), saveAccount)), accMsg.el);
}

export function mailApp(pc: Pc, app: AfterChange): HTMLElement {
  let reading = -1;
  return livePanel((refresh) => {
    const account = accountBox(pc, app);
    const to = input({ placeholder: 'luis@aula.lab, …' });
    const subject = input();
    const body = el('textarea', { rows: '5', 'aria-label': t('mail.message') });
    const sendMsg = message();
    let sending = false;
    const send = (): void => {
      if (!pc.mailAccount) return sendMsg.error(t('mail.needAccount'));
      if (sending) return; // a double click sends once
      sending = true;
      sendMsg.ok(t('pc.loading')); // a server outside the page answers later (0.94.0)
      const draft = [to.value, subject.value, body.value].join('\0');
      void drive(pc.hooks, sendMailSteps(pc, pc.mailAccount, to.value.split(',').map((x) => x.trim()).filter(Boolean), subject.value, body.value)).then((r) => {
        sending = false;
        app.afterCommand();
        if (!r.ok) return sendMsg.error(r.text);
        // Cleared only if it is still the mail sent: another one typed meanwhile stays (review).
        if ([to.value, subject.value, body.value].join('\0') === draft) { to.value = ''; subject.value = ''; body.value = ''; }
        sendMsg.ok(t('mail.sent', { text: r.text }));
      });
    };
    const recvMsg = message();
    const receive = (): void => {
      if (!pc.mailAccount) return recvMsg.error(t('mail.needAccount'));
      const account = pc.mailAccount;
      recvMsg.ok(t('pc.loading'));
      void drive(pc.hooks, receiveMailSteps(pc, account)).then((r) => {
        app.afterCommand();
        if (pc.mailAccount !== account) return recvMsg.clear(); // another account meanwhile: not its mail
        if (!r.ok) return recvMsg.error(r.text);
        recvMsg.clear();
        pc.inbox = account.protocol === 'IMAP' ? [...r.messages] : [...pc.inbox, ...r.messages];
        reading = -1;
        refresh();
      });
    };
    const open = pc.inbox[reading];
    return [
      account,
      el('h3', {}, t('mail.compose')),
      el('div', { class: 'grid2' }, field(t('mail.to'), to), field(t('mail.subject'), subject)), field(t('mail.message'), body),
      el('div', { class: 'actions' }, button(t('mail.send'), send)), sendMsg.el,
      el('h3', {}, t('mail.inbox')),
      el('div', { class: 'actions' }, button(t('mail.receive'), receive)), recvMsg.el,
      table(pc.inbox.map((m, i) => ({ m, i })), [
        { label: t('mail.from'), value: (x) => x.m.from, mono: true }, { label: t('mail.subject'), value: (x) => x.m.subject || t('mail.noSubject') }, { label: t('mail.date'), value: (x) => formatLeaseTime(x.m.date) },
      ], { empty: t('mail.empty'), onSelect: (x) => { reading = x.i; refresh(); }, selected: (x) => x.i === reading }),
      open ? el('article', { class: 'mail-read' }, el('h4', {}, open.subject || t('mail.noSubject')), el('p', { class: 'muted' }, t('mail.fromTo', { from: open.from, to: open.to.join(', ') })), el('pre', { class: 'mail-body' }, open.body)) : null,
    ].filter((x): x is HTMLElement => x !== null);
  });
}
