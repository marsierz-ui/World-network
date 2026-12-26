// The fixed name of every button, link, switch and list of a React app, for xt-speed.js: data-xt="contact-form.save".
// Master copy: feedback-loop packages/xt-speed/xt-names-vite.mjs. Apps keep a byte-identical copy in scripts/.
// The names are added while Vite builds; the source stays as it is. A data-xt written by hand stays too.
//
//   vite.config.ts:  import { xtNames } from './scripts/xt-names-vite.mjs';   plugins: [xtNames(), react()]
//   find a button:   node scripts/xt-names-vite.mjs contact-form.save          (without a name: all of them)
//
// A name is the file and the words in the code (the button's text, aria-label or title), never a value: of
// `Delete ${name}` only "delete" is left, so nobody's name can get into it. Without words: what it calls, or its class.
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const TAGS = new Set(['button', 'a', 'select', 'summary', 'Link', 'NavLink']); // the router's links hand data-xt on
const LITTLE = new Set('a an the your this that these it its is are of or in on at for with to from by as be'.split(' '));

/** Lower case with hyphens, at most five words; '' when nothing is left. */
export function kebab(text, most = 5) {
  const words = String(text).replace(/&[a-z]+;/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').normalize('NFD').replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !/^\d/.test(w));
  const big = words.filter((w) => !LITTLE.has(w));
  return (big.length ? big : words).slice(0, most).join('-').slice(0, 32).replace(/-+$/, '');
}

const kids = (n) => Object.entries(n).flatMap(([k, v]) => (k === 'parent' ? [] : Array.isArray(v) ? v : [v])).filter((v) => v && typeof v.type === 'string');
function walk(n, see, within = '') {
  const own = n.type === 'FunctionDeclaration' && n.id ? n.id.name : n.type === 'VariableDeclarator' && n.id.name && /Function/.test(n.init?.type || '') ? n.id.name : within;
  see(n, own);
  for (const k of kids(n)) walk(k, see, own);
}
/** The words an expression can show: strings and the fixed parts of templates; of t('Save') the text, of a ? b : c the first with words. */
function words(n) {
  if (!n) return '';
  switch (n.type) {
    case 'Literal': return typeof n.value === 'string' ? n.value : '';
    case 'JSXText': return n.value;
    case 'TemplateLiteral': return n.quasis.map((q) => q.value.cooked).join(' ');
    case 'JSXExpressionContainer': case 'TSAsExpression': case 'ParenthesizedExpression': return words(n.expression);
    case 'ConditionalExpression': return kebab(words(n.consequent)) ? words(n.consequent) : words(n.alternate);
    case 'LogicalExpression': return words(n.right);
    case 'BinaryExpression': return n.operator === '+' ? `${words(n.left)} ${words(n.right)}` : '';
    case 'CallExpression': return n.callee.type === 'Identifier' && /^(t|tr|_)$/.test(n.callee.name) ? words(n.arguments[0]) : '';
    case 'JSXElement': return /^(svg|select|Icon)$/.test(n.openingElement.name.name) || attr(n.openingElement, 'aria-hidden') ? '' : n.children.map(words).join(' ');
    case 'JSXFragment': return n.children.map(words).join(' ');
    default: return '';
  }
}
const attr = (open, name) => open.attributes.find((a) => a.type === 'JSXAttribute' && a.name.name === name);
/** What a press calls: onClick={() => void save(x)} is "save". */
function called(open) {
  let found = '';
  const a = attr(open, 'onClick') || attr(open, 'onChange');
  if (a && a.value) walk(a.value, (n) => {
    if (found) return;
    if (n.type === 'JSXExpressionContainer' && n.expression.type === 'Identifier') found = n.expression.name;
    if (n.type === 'CallExpression') { const c = n.callee; const name = c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' ? c.property.name : ''; if (name && !/^(preventDefault|stopPropagation|String|Number)$/.test(name)) found = name; }
  });
  return found;
}
function nameOf(el) {
  const open = el.openingElement; const of = (k) => { const a = attr(open, k); return a ? words(a.value) : ''; };
  const tag = open.name.name;
  for (const text of [tag === 'select' ? '' : el.children.map(words).join(' '), of('aria-label'), of('title'), of('id'), of('to'), called(open), of('placeholder'), of('name'), attr(open, 'className')?.value?.type === 'Literal' ? of('className').split(' ')[0] : '']) if (kebab(text).length > 1) return kebab(text); // a single letter is the x that closes
  return tag.toLowerCase();
}

/** The controls of one file, in order: { name, index (where the attribute goes), line, own }. */
export function controlsIn(code, file, parseAst) {
  const list = [];
  walk(parseAst(code, { lang: 'tsx' }), (n, within) => {
    if (n.type !== 'JSXElement') return;
    const open = n.openingElement; const tag = open.name.name;
    const box = tag === 'input' && /^(checkbox|radio|submit|button)$/.test(words(attr(open, 'type')?.value));
    if (!TAGS.has(tag) && !box) return;
    const own = attr(open, 'data-xt');
    list.push({ own: !!own, given: own ? words(own.value) : '', words: own ? '' : nameOf(n), within, index: open.name.end, line: code.slice(0, open.start).split('\n').length });
  });
  const base = kebab(file.split('/').pop().replace(/\.\w+$/, ''));
  const seen = new Map();
  const count = (k) => { seen.set(k, (seen.get(k) || 0) + 1); return seen.get(k); };
  const twice = new Set(list.map((c) => c.words).filter((w, i, all) => w && all.indexOf(w) !== i));
  for (const c of list) {
    if (c.own) { c.name = c.given; continue; }
    const name = `${base}.${c.words}${twice.has(c.words) && kebab(c.within) ? `.${kebab(c.within, 3)}` : ''}`.slice(0, 56).replace(/[-.]+$/, '');
    const n = count(name);
    c.name = n > 1 ? `${name}.${n}` : name;
  }
  return list;
}
export function named(code, file, parseAst) {
  let out = code;
  for (const c of controlsIn(code, file, parseAst).reverse()) if (!c.own) out = `${out.slice(0, c.index)} data-xt="${c.name}"${out.slice(c.index)}`;
  return out;
}

export function xtNames() {
  let parseAst;
  return {
    name: 'xt-names', enforce: 'pre', apply: 'build',
    async buildStart() { ({ parseAst } = await import('vite')); },
    // On one line with what was there, so the lines of a source map stay right.
    transform(code, id) { const file = id.split('?')[0]; return /\/src\/.+\.tsx$/.test(file) ? { code: named(code, file, parseAst), map: null } : null; },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { parseAst } = await import(pathToFileURL(createRequire(join(process.cwd(), 'x.js')).resolve('vite')).href);
  const files = readdirSync('src', { recursive: true }).filter((f) => /\.tsx$/.test(f) && !/\.test\./.test(f)).sort();
  for (const f of files) for (const c of controlsIn(readFileSync(join('src', f), 'utf8'), f.replaceAll('\\', '/'), parseAst)) if (!process.argv[2] || c.name === process.argv[2]) console.log(`${c.name || '(computed)'}\tsrc/${f.replaceAll('\\', '/')}:${c.line}`);
}
