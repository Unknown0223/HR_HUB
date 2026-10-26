/**
 * Index of the platform's own REST API built from the runtime OpenAPI document, so the
 * assistant can find and call any endpoint the user could call from the UI.
 */

import { API_BODIES } from './api-bodies.generated';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type ApiOp = {
  method: HttpMethod;
  /** Full path template, e.g. /api/hr/absences/{id} */
  path: string;
  /** e.g. Hr.createAbsence */
  name: string;
  params: { name: string; in: 'path' | 'query'; type: string; required: boolean }[];
  /** Compact body description, or null when the endpoint takes no JSON body */
  body: string | null;
  multipart: boolean;
  /** Binary form fields of a multipart endpoint (filled from chat attachments) */
  fileFields: string[];
  words: string[];
  pattern: RegExp;
};

type Json = Record<string, unknown>;

const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

/**
 * Endpoints the assistant must never touch: credentials, sessions, its own key store,
 * raw device/telegram plumbing and binary downloads.
 */
const EXCLUDED = [
  /^\/api\/auth\//,
  /^\/api\/ai(\/|$)/,
  /^\/api\/health/,
  /^\/api\/public\//,
  /^\/api\/mobile\/v1\//,
  /^\/api\/telegram\//,
  /^\/api\/storage\//,
  /^\/api\/tracking\/pings/,
  /^\/api\/attendance\/office-link/,
  /\/sessions?(\/|$)/,
  /password|secret|credential|token|webhook|vault|smtp|api-?key/i,
  /\/(download|export|file|photo|avatar|image|video|pdf|xlsx|print)(\/|$)/i,
  /^\/api\/mail\/settings/,
  /^\/api\/tenants(\/|$)/,
];

let ops: ApiOp[] = [];

const splitWords = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9а-яё]+/i)
    .filter((w) => w.length > 1);

function deref(doc: Json, node: unknown): Json | null {
  if (!node || typeof node !== 'object') return null;
  const ref = (node as Json).$ref;
  if (typeof ref === 'string' && ref.startsWith('#/components/schemas/')) {
    const schemas = ((doc.components as Json | undefined)?.schemas ?? {}) as Json;
    return (schemas[ref.slice('#/components/schemas/'.length)] as Json | undefined) ?? null;
  }
  return node as Json;
}

function typeOf(doc: Json, schema: unknown, depth: number): string {
  const s = deref(doc, schema);
  if (!s) return 'any';
  if (Array.isArray(s.enum)) return (s.enum as unknown[]).map((v) => JSON.stringify(v)).join('|');
  if (s.type === 'array') return `${typeOf(doc, s.items, depth)}[]`;
  if (s.type === 'object' || s.properties) return depth > 0 ? describeObject(doc, s, depth - 1) : 'object';
  const fmt = typeof s.format === 'string' ? `:${s.format}` : '';
  return `${String(s.type ?? 'any')}${fmt}`;
}

function describeObject(doc: Json, s: Json, depth: number): string {
  const props = (s.properties ?? {}) as Json;
  const required = new Set(Array.isArray(s.required) ? (s.required as string[]) : []);
  const parts = Object.entries(props).map(([k, v]) => {
    const d = deref(doc, v);
    const desc = typeof d?.description === 'string' ? ` /*${d.description.slice(0, 60)}*/` : '';
    return `${k}${required.has(k) ? '' : '?'}: ${typeOf(doc, v, depth)}${desc}`;
  });
  return parts.length ? `{ ${parts.join('; ')} }` : 'object';
}

function compileTemplate(path: string): RegExp {
  const src = path
    .split('/')
    .map((seg) => (/^\{[^}]+\}$/.test(seg) ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('/');
  return new RegExp(`^${src}$`);
}

const paramCount = (path: string) => (path.match(/\{/g) ?? []).length;

export function excludedPath(path: string): boolean {
  return EXCLUDED.some((re) => re.test(path));
}

/** Builds the index; called once from bootstrap with the Swagger document. */
export function setOpenApiDocument(doc: unknown): void {
  const d = (doc ?? {}) as Json;
  const paths = (d.paths ?? {}) as Record<string, Json>;
  const out: ApiOp[] = [];
  for (const [path, item] of Object.entries(paths)) {
    if (excludedPath(path)) continue;
    for (const method of METHODS) {
      const op = item[method.toLowerCase()] as Json | undefined;
      if (!op) continue;
      const params = [...((item.parameters as Json[]) ?? []), ...((op.parameters as Json[]) ?? [])]
        .map((p) => deref(d, p))
        .filter((p): p is Json => !!p && (p.in === 'path' || p.in === 'query'))
        .map((p) => ({
          name: String(p.name),
          in: p.in as 'path' | 'query',
          type: typeOf(d, p.schema, 0),
          required: Boolean(p.required),
        }));
      const content = ((op.requestBody as Json | undefined)?.content ?? {}) as Json;
      const multipart = Boolean(content['multipart/form-data']);
      const formSchema = deref(d, (content['multipart/form-data'] as Json | undefined)?.schema);
      const fileFields = Object.entries((formSchema?.properties ?? {}) as Json)
        .filter(([, v]) => {
          const p = deref(d, v);
          return p?.format === 'binary' || deref(d, p?.items)?.format === 'binary';
        })
        .map(([k]) => k);
      const jsonSchema = (content['application/json'] as Json | undefined)?.schema;
      const documented = jsonSchema ? typeOf(d, jsonSchema, 2) : null;
      const body = documented && documented !== 'object' ? documented : API_BODIES[`${method} ${path}`] ?? documented;
      const rawName = String(op.operationId ?? `${method} ${path}`);
      const name = rawName.replace(/Controller_/, '.');
      out.push({
        method,
        path,
        name,
        params,
        body,
        multipart,
        fileFields: multipart && !fileFields.length ? ['file'] : fileFields,
        words: [...new Set([...splitWords(path), ...splitWords(rawName.replace(/Controller_/, ' '))])],
        pattern: compileTemplate(path),
      });
    }
  }
  ops = out;
}

export function apiOps(): readonly ApiOp[] {
  return ops;
}

/** Normalizes a model-supplied path to `/api/...` without query string. */
export function normalizeApiPath(raw: string): string {
  let p = raw.trim().split('?')[0].replace(/^https?:\/\/[^/]+/i, '');
  if (!p.startsWith('/')) p = `/${p}`;
  if (!p.startsWith('/api/')) p = `/api${p}`;
  return p.replace(/\/+$/, '') || '/api';
}

export function matchOp(method: string, path: string): ApiOp | null {
  const m = method.toUpperCase();
  const candidates = ops.filter((o) => o.method === m && o.pattern.test(path));
  if (!candidates.length) return null;
  // Prefer the most literal template: /hr/absences/bulk-action over /hr/absences/{id}.
  return [...candidates].sort((a, b) => paramCount(a.path) - paramCount(b.path))[0];
}

export function describeOp(o: ApiOp): string {
  const params = o.params.map((p) => `${p.in === 'path' ? ':' : '?'}${p.name}${p.required ? '' : '?'}=${p.type}`).join(' ');
  const body = o.multipart
    ? ` body: multipart — файл из вложений: files: { ${o.fileFields.map((f) => `"${f}": "<attachmentId>"`).join(', ')} }`
    : o.body
      ? ` body: ${o.body}`
      : '';
  return `${o.method} ${o.path} — ${o.name}${params ? ` [${params}]` : ''}${body}`.slice(0, 1500);
}

export function searchApi(query: string, opts: { method?: string; limit?: number } = {}): ApiOp[] {
  const terms = splitWords(query);
  const method = opts.method?.toUpperCase();
  const scored = ops
    .filter((o) => !method || o.method === method)
    .map((o) => {
      let score = 0;
      for (const t of terms) {
        if (o.words.includes(t)) score += 3;
        else if (o.words.some((w) => w.startsWith(t) || t.startsWith(w))) score += 1.5;
        else if (o.path.toLowerCase().includes(t)) score += 1;
      }
      return { o, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.o.path.length - b.o.path.length);
  return scored.slice(0, opts.limit ?? 15).map((x) => x.o);
}

/** Top-level groups with counts, so the model can orient itself before searching. */
export function apiGroups(): string {
  const counts = new Map<string, number>();
  for (const o of ops) {
    const nested = /^\/api\/(payroll|hr|catalog)\//.test(o.path);
    const seg = o.path.split('/').slice(2, nested ? 4 : 3).join('/');
    counts.set(seg, (counts.get(seg) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([g, n]) => `${g}(${n})`)
    .join(', ');
}
