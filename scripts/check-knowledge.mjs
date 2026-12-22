#!/usr/bin/env node
// Check outbound links from AGENTS.md and knowledge pages. VitePress checks the published site.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const entry = join(root, 'AGENTS.md');
const dir = join(root, 'docs/knowledge');
const pages = readdirSync(dir, { recursive: true }).filter(name => name.endsWith('.md')).map(name => join(dir, name));
const links = new Map([entry, ...pages].map(file => [file, []]));
const errors = [];

// Blank out HTML comments instead of deleting them: deleting can re-form markup across the gap,
// and keeping the offsets means links and headings inside comments simply stop matching.
function withoutComments(text) {
  let result = '';
  let last = 0;
  for (let start = text.indexOf('<!--'); start !== -1; start = text.indexOf('<!--', last)) {
    const end = text.indexOf('-->', start + 4);
    if (end === -1) break;
    result += text.slice(last, start) + ' '.repeat(end + 3 - start);
    last = end + 3;
  }
  return result + text.slice(last);
}

function markdown(file) {
  return withoutComments(readFileSync(file, 'utf8').replace(/^ *(```|~~~).*?^ *\1[ \t]*\r?$/gms, ''));
}

// shortcut: GitHub-style ATX headings and inline links, extend if knowledge pages adopt other Markdown forms.
function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function headings(file) {
  const ids = new Set();
  for (const [, title] of markdown(file).matchAll(/^#{1,6}\s+(.+)$/gm)) {
    const base = title.trim().toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-');
    let id = base;
    for (let i = 1; ids.has(id); i++) id = base + '-' + i;
    ids.add(id);
  }
  return ids;
}

for (const [file, targets] of links) {
  const body = markdown(file).replace(/`[^`\n]*`/g, '');
  for (const [, href] of body.matchAll(/\[[^\]\n]*\]\(\s*([^\s)]+)(?:\s+"[^"]*")?\s*\)/g)) {
    if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) continue;
    const source = relative(root, file) + ' → ' + href;
    const [path, anchor] = href.split('#');
    const decodedPath = decode(path);
    const decodedAnchor = decode(anchor ?? '');
    if (decodedPath === null || decodedAnchor === null) {
      errors.push(source + ' (malformed percent-encoding)');
      continue;
    }
    const target = path ? resolve(dirname(file), decodedPath) : file;
    if (relative(root, target).split(sep)[0] === '..' || !statSync(target, { throwIfNoEntry: false })) {
      errors.push(source + ' (missing or outside repository)');
    } else if (anchor && target.endsWith('.md') && !headings(target).has(decodedAnchor)) {
      errors.push(source + ' (missing heading)');
    } else if (links.has(target)) {
      targets.push(target);
    }
  }
}

// A group of pages can link to each other and still be unreachable from the entry point.
const reachable = new Set([entry]);
for (const file of reachable) for (const target of links.get(file)) reachable.add(target);
for (const file of pages) if (!reachable.has(file)) errors.push(relative(root, file) + ' (unreachable from AGENTS.md)');

if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Knowledge links and headings OK (' + pages.length + ' reachable pages).');
}
