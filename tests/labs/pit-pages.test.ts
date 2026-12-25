/**
 * 0.136.0: the mine's websites (labs-pit-pages.ts, labs-pit-wiki.ts) are HTML5 pages with their style sheet and pictures,
 * every link to a style sheet or picture is a file of the same site, and once the chapter is done every site of the
 * server falls back to the error pages under /error (404, 403 and the admin site's 401).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PIT_ADMIN, PIT_CSS, PIT_ERRORS, PIT_SITE } from '../../src/net/labs-pit-pages.ts';
import { PIT_WIKI, THORIN_SITE } from '../../src/net/labs-pit-wiki.ts';
import { runPitStage } from '../../src/net/labs-pit.ts';
import { missionStart } from '../../src/labs/mission-build.ts';
import { createShell } from '../../src/shells/factory.ts';
import type { Host } from '../../src/devices/host.ts';

/** Each site with the path it is served at (where its absolute links start); the error pages get pit.css in their mission. */
const SITES = [
  ['sitio', PIT_SITE, '/'], ['error', { ...PIT_ERRORS, 'pit.css': PIT_CSS }, '/error/'], ['admin', PIT_ADMIN, '/'], ['wiki', PIT_WIKI, '/'], ['thorin', THORIN_SITE, '/~thorin/'],
] as const;

const pages = (files: Readonly<Record<string, string>>): [string, string][] => Object.entries(files).filter(([f]) => f.endsWith('.html'));
const links = (html: string): string[] => [...html.matchAll(/<(?:img src|link rel="stylesheet" href)="([^"]+)"/g)].map((m) => m[1]!);

test('every page of every site is HTML5 with lang, charset, viewport, header, main, footer, its style sheet and a picture', () => {
  for (const [name, files] of SITES) {
    for (const [file, html] of pages(files)) {
      const where = `${name}/${file}`;
      assert.match(html, /^<!DOCTYPE html>\n<html lang="es">/, where);
      for (const re of [/<meta charset="utf-8">/, /<meta name="viewport"/, /<title>[^<]+<\/title>/, /<header>/, /<main>/, /<footer>/, /<h1>/, /<link rel="stylesheet"/]) assert.match(html, re, `${where}: ${re}`);
      assert.ok((html.match(/<img /g) ?? []).length >= 1, `${where} has a picture`);
      for (const img of html.match(/<img [^>]*>/g) ?? []) assert.match(img, / alt="[^"]+"/, `${where}: ${img}`);
    }
  }
});

test('every style sheet and picture a page links is a file of its own site (absolute links from where the site is served)', () => {
  for (const [name, files, base] of SITES) {
    for (const [file, html] of pages(files)) {
      for (const href of links(html)) {
        const path = href.startsWith('/') ? href.slice(base.length) : href;
        assert.ok(href.startsWith('/') ? href.startsWith(base) : true, `${name}/${file}: ${href} outside ${base}`);
        assert.ok(path in files, `${name}/${file}: ${href} is not a file of the site`);
      }
    }
  }
});

test('every picture is an SVG with its own title, and every style sheet uses the mine’s palette', () => {
  for (const [name, files] of SITES) {
    for (const [file, text] of Object.entries(files)) {
      if (file.endsWith('.svg')) assert.match(text, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"[^>]* role="img">\n<title>[^<]+<\/title>/, `${name}/${file}`);
      if (file.endsWith('.css')) assert.match(text, /--veta: #c8962e/, `${name}/${file}`);
    }
  }
});

test('the chapter done: every site falls back to the mine’s error pages, and the pictures are served as SVG', () => {
  const t = missionStart('apache-userdir');
  runPitStage(t, 5);
  const pc = createShell(t.byLabel('PC1') as Host, 'linux');
  const get = (args: string): string => pc.run(`curl -s -w "|%{http_code}|%{content_type}" ${args}`).join('\n');
  for (const url of ['http://pit.dwf/no-existe.html', 'http://wiki.pit.dwf/no-existe.html', 'http://pit.dwf/~thorin/no-existe.html', '-u balin:pico-y-pala http://pit.dwf:8080/no-existe.html']) {
    assert.match(get(url), /Derrumbe en esta galería \(404\)[\s\S]*\|404\|/, url);
  }
  assert.match(get('http://pit.dwf:8080/'), /Acceso restringido \(401\)[\s\S]*\|401\|/);
  assert.match(get('-u balin:mala http://pit.dwf:8080/turnos.html'), /Acceso restringido[\s\S]*\|401\|/);
  assert.match(get('http://pit.dwf/reservas.txt'), /Paso cerrado \(403\)[\s\S]*\|403\|/);
  for (const url of ['http://wiki.pit.dwf/error/img/derrumbe.svg', 'http://pit.dwf/img/logo.svg', 'http://wiki.pit.dwf/img/grisu.svg', 'http://pit.dwf/~thorin/img/yunque.svg', '-u balin:pico-y-pala http://pit.dwf:8080/img/libro.svg']) {
    assert.match(get(url), /<svg[\s\S]*\|200\|image\/svg\+xml/, url);
  }
  assert.match(get('-u balin:pico-y-pala http://pit.dwf:8080/css/admin.css'), /--cobre[\s\S]*\|200\|text\/css/);
});
