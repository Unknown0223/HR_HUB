#!/usr/bin/env node
/**
 * Generates src/ai/api-bodies.generated.ts: the JSON body shape of every controller route,
 * read from the TypeScript types. Many routes take inline `@Body() body: {...}` types that
 * Swagger cannot describe, and the assistant needs the shape to call them.
 *
 *   node scripts/gen-ai-api-bodies.js         # regenerate
 *   node scripts/gen-ai-api-bodies.js --check # exit 1 if the file is stale
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'src/ai/api-bodies.generated.ts');
const HTTP = { Get: 'GET', Post: 'POST', Put: 'PUT', Patch: 'PATCH', Delete: 'DELETE' };
const MAX_LEN = 1500;

const configPath = path.join(ROOT, 'tsconfig.json');
const config = ts.parseJsonConfigFileContent(ts.readConfigFile(configPath, ts.sys.readFile).config, ts.sys, ROOT);
const program = ts.createProgram(
  config.fileNames.filter((f) => f.endsWith('.controller.ts')),
  config.options,
);
const checker = program.getTypeChecker();

const decoratorsOf = (node) => (ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : []);

function decoratorCall(dec) {
  const e = dec.expression;
  if (!ts.isCallExpression(e)) return null;
  const name = ts.isIdentifier(e.expression) ? e.expression.text : null;
  return name ? { name, args: e.arguments } : null;
}

function literalPath(args) {
  const a = args[0];
  if (!a) return '';
  if (ts.isStringLiteralLike(a)) return a.text;
  if (ts.isObjectLiteralExpression(a)) {
    const p = a.properties.find((x) => x.name && x.name.getText() === 'path');
    if (p && ts.isPropertyAssignment(p) && ts.isStringLiteralLike(p.initializer)) return p.initializer.text;
  }
  if (ts.isArrayLiteralExpression(a) && a.elements[0] && ts.isStringLiteralLike(a.elements[0])) return a.elements[0].text;
  return null;
}

function joinPath(prefix, sub) {
  const p = ['api', prefix, sub]
    .filter(Boolean)
    .join('/')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '')
    .replace(/:([A-Za-z_]\w*)/g, '{$1}');
  return `/${p}`;
}

const isPlainObject = (t) =>
  (t.flags & ts.TypeFlags.Object) !== 0 &&
  !checker.isArrayType(t) &&
  !['Date', 'Buffer', 'Decimal'].includes(t.symbol?.name ?? '') &&
  checker.getPropertiesOfType(t).length > 0;

function render(type, depth) {
  if (type.isUnion()) {
    const parts = type.types.filter((t) => !(t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)));
    if (parts.length === 1) return render(parts[0], depth);
    const names = [...new Set(parts.map((t) => render(t, depth)))];
    const bool = names.includes('true') && names.includes('false');
    return (bool ? [...names.filter((n) => n !== 'true' && n !== 'false'), 'boolean'] : names).join('|');
  }
  if (checker.isArrayType(type)) {
    const [el] = checker.getTypeArguments(type);
    return `${el ? render(el, depth) : 'any'}[]`;
  }
  if (isPlainObject(type)) {
    if (depth <= 0) return 'object';
    const props = checker.getPropertiesOfType(type).map((s) => {
      const decl = s.valueDeclaration ?? s.declarations?.[0];
      const t = decl ? checker.getTypeOfSymbolAtLocation(s, decl) : checker.getDeclaredTypeOfSymbol(s);
      const optional = (s.flags & ts.SymbolFlags.Optional) !== 0;
      return `${s.name}${optional ? '?' : ''}: ${render(t, depth - 1)}`;
    });
    return `{ ${props.join('; ')} }`;
  }
  return checker.typeToString(type).replace(/\bimport\("[^"]+"\)\./g, '');
}

const out = {};
for (const sf of program.getSourceFiles()) {
  if (!sf.fileName.endsWith('.controller.ts') || sf.fileName.includes('node_modules')) continue;
  ts.forEachChild(sf, function visit(node) {
    if (!ts.isClassDeclaration(node)) return;
    const ctrl = decoratorsOf(node).map(decoratorCall).find((d) => d && d.name === 'Controller');
    if (!ctrl) return;
    const prefix = literalPath(ctrl.args);
    if (prefix === null) return;
    for (const m of node.members) {
      if (!ts.isMethodDeclaration(m)) continue;
      const route = decoratorsOf(m).map(decoratorCall).find((d) => d && HTTP[d.name]);
      if (!route || route.name === 'Get') continue;
      const sub = literalPath(route.args);
      if (sub === null) continue;
      const fields = [];
      let whole = null;
      for (const p of m.parameters) {
        const body = decoratorsOf(p).map(decoratorCall).find((d) => d && d.name === 'Body');
        if (!body) continue;
        const t = checker.getTypeAtLocation(p);
        const key = body.args[0] && ts.isStringLiteralLike(body.args[0]) ? body.args[0].text : null;
        if (key) fields.push(`${key}${p.questionToken ? '?' : ''}: ${render(t, 2)}`);
        else whole = render(t, 3);
      }
      const shape = whole ?? (fields.length ? `{ ${fields.join('; ')} }` : null);
      if (!shape || shape === 'any' || shape === 'object') continue;
      out[`${HTTP[route.name]} ${joinPath(prefix, sub)}`] = shape.length > MAX_LEN ? `${shape.slice(0, MAX_LEN)}…` : shape;
    }
  });
}

const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
const text = `// Generated by scripts/gen-ai-api-bodies.js — do not edit by hand.
/* eslint-disable */
export const API_BODIES: Record<string, string> = ${JSON.stringify(sorted, null, 2)};
`;

if (process.argv.includes('--check')) {
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (current !== text) {
    console.error('src/ai/api-bodies.generated.ts is stale — run: node scripts/gen-ai-api-bodies.js');
    process.exit(1);
  }
  console.log(`api bodies up to date (${Object.keys(sorted).length} routes)`);
} else {
  fs.writeFileSync(OUT, text);
  console.log(`wrote ${Object.keys(sorted).length} routes to ${path.relative(ROOT, OUT)}`);
}
