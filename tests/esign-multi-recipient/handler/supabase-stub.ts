// Test double for @supabase/supabase-js: a PostgREST-shaped query builder over a REAL Postgres (npm:pg),
// plus in-memory storage. Every statement runs as role service_role, exactly like the edge function's admin client.
import pg from 'npm:pg@8.11.3'

export const storageMap = new Map<string, Uint8Array>()   // "bucket/path" -> bytes
let pool: any = null
export function setPool(p: any) { pool = p }
export function makePool(cfg: any) { return new pg.Pool({ ...cfg, max: 12 }) }

const SERVICE = JSON.stringify({ role: 'service_role' })
async function withRole(claims: string, role: string, fn: (c: any) => Promise<any>) {
  const c = await pool.connect()
  try {
    await c.query('begin'); await c.query(`set local role ${role}`); await c.query(`select set_config('request.jwt.claims',$1,true)`, [claims])
    const r = await fn(c); await c.query('commit'); return r
  } catch (e) { try { await c.query('rollback') } catch (_) { /* ignore */ } throw e }
  finally { c.release() }
}
const colTypes = new Map<string, Record<string, string>>()
async function typesOf(table: string) {
  if (!colTypes.has(table)) {
    const r = await pool.query(`select column_name,data_type from information_schema.columns where table_schema='public' and table_name=$1`, [table])
    colTypes.set(table, Object.fromEntries(r.rows.map((x: any) => [x.column_name, x.data_type])))
  }
  return colTypes.get(table)!
}
const q = (id: string) => '"' + id.replace(/"/g, '""') + '"'
const err = (e: any) => ({ message: String(e?.message || e), code: e?.code, details: e?.detail })

class Builder {
  op = 'select'; payload: any = null; filters: [string, string, any][] = []; ord: [string, boolean][] = []; lim: number | null = null
  mode: 'maybe' | null = null; conflict: string | null = null; returning = false
  constructor(public table: string) {}
  select(_c?: string) { if (this.op !== 'select') this.returning = true; return this }
  insert(p: any) { this.op = 'insert'; this.payload = p; return this }
  update(p: any) { this.op = 'update'; this.payload = p; return this }
  upsert(p: any, o?: any) { this.op = 'upsert'; this.payload = p; this.conflict = o?.onConflict || null; return this }
  delete() { this.op = 'delete'; return this }
  eq(c: string, v: any) { this.filters.push([c, '=', v]); return this }
  neq(c: string, v: any) { this.filters.push([c, '<>', v]); return this }
  gte(c: string, v: any) { this.filters.push([c, '>=', v]); return this }
  lte(c: string, v: any) { this.filters.push([c, '<=', v]); return this }
  gt(c: string, v: any) { this.filters.push([c, '>', v]); return this }
  lt(c: string, v: any) { this.filters.push([c, '<', v]); return this }
  is(c: string, v: any) { this.filters.push([c, 'is', v]); return this }
  in(c: string, v: any[]) { this.filters.push([c, 'in', v]); return this }
  order(c: string, o?: any) { this.ord.push([c, o?.ascending !== false]); return this }
  limit(n: number) { this.lim = n; return this }
  maybeSingle() { this.mode = 'maybe'; return this }
  single() { this.mode = 'maybe'; return this }
  then(res: any, rej: any) { return this.run().then(res, rej) }
  async run() {
    try {
      const types = await typesOf(this.table)
      const params: any[] = []
      const bind = (col: string | null, v: any) => {
        if (col && /json/.test(types[col] || '') && v !== null && typeof v !== 'string') { params.push(JSON.stringify(v)); return `$${params.length}::jsonb` }
        params.push(v); return `$${params.length}`
      }
      const where = () => this.filters.length ? ' where ' + this.filters.map(([c, o, v]) => {
        if (o === 'is') return `${q(c)} is ${v === null ? 'null' : v}`
        if (o === 'in') { params.push(v); return `${q(c)} = any($${params.length})` }
        return `${q(c)} ${o} ${bind(c, v)}`
      }).join(' and ') : ''
      let sql = ''
      const rowsOf = () => Array.isArray(this.payload) ? this.payload : [this.payload]
      if (this.op === 'select') {
        sql = `select * from public.${q(this.table)}${where()}`
        if (this.ord.length) sql += ' order by ' + this.ord.map(([c, a]) => `${q(c)} ${a ? 'asc' : 'desc'}`).join(',')
        if (this.lim != null) sql += ` limit ${this.lim}`
        else if (this.mode === 'maybe') sql += ' limit 2'
      } else if (this.op === 'insert' || this.op === 'upsert') {
        const rows = rowsOf(); const cols = [...new Set(rows.flatMap((r: any) => Object.keys(r)))]
        const vals = rows.map((r: any) => '(' + cols.map(c => bind(c, r[c] === undefined ? null : r[c])).join(',') + ')').join(',')
        sql = `insert into public.${q(this.table)}(${cols.map(q).join(',')}) values ${vals}`
        if (this.op === 'upsert' && this.conflict) sql += ` on conflict(${this.conflict.split(',').map(q).join(',')}) do update set ${cols.map(c => `${q(c)}=excluded.${q(c)}`).join(',')}`
        if (this.returning) sql += ' returning *'
      } else if (this.op === 'update') {
        const cols = Object.keys(this.payload)
        sql = `update public.${q(this.table)} set ${cols.map(c => `${q(c)}=${bind(c, this.payload[c])}`).join(',')}${where()}`
        if (this.returning) sql += ' returning *'
      } else { sql = `delete from public.${q(this.table)}${where()}` }
      const r = await withRole(SERVICE, 'service_role', c => c.query(sql, params))
      let data: any = this.op === 'select' || this.returning ? r.rows : null
      if (this.mode && data) {
        if (data.length > 1) return { data: null, error: { message: 'multiple rows' } }
        data = data[0] ?? null
      }
      return { data, error: null }
    } catch (e) { return { data: null, error: err(e) } }
  }
}
// supabase's .single() after insert().select()

const fnMeta = new Map<string, any[]>()
async function rpc(name: string, args: Record<string, any> = {}) {
  try {
    if (!fnMeta.has(name)) {
      const r = await pool.query(`select p.proargnames, (select array_agg(format_type(t,null)) from unnest(p.proargtypes) t) as types, p.proretset
        from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=$1`, [name])
      fnMeta.set(name, r.rows)
    }
    const cands = fnMeta.get(name)!
    const keys = Object.keys(args)
    const m = cands.find(c => keys.every(k => (c.proargnames || []).includes(k))) || cands[0]
    if (!m) return { data: null, error: { message: `function ${name} does not exist` } }
    const params: any[] = []
    const parts = keys.map(k => {
      const t = m.types[m.proargnames.indexOf(k)]
      params.push(/json/.test(t) && typeof args[k] !== 'string' ? JSON.stringify(args[k]) : args[k] === undefined ? null : args[k])
      return `${q(k)} => $${params.length}::${t}`
    })
    const call = `public.${q(name)}(${parts.join(',')})`
    const r = await withRole(SERVICE, 'service_role', c => c.query(m.proretset ? `select * from ${call}` : `select ${call} as r`, params))
    return { data: m.proretset ? r.rows : r.rows[0]?.r ?? null, error: null }
  } catch (e) { return { data: null, error: err(e) } }
}
function storage(bucket: string) {
  return {
    async upload(path: string, bytes: Uint8Array | ArrayBuffer, o?: any) {
      const k = `${bucket}/${path}`
      if (storageMap.has(k) && !o?.upsert) return { data: null, error: { message: 'The resource already exists' } }
      storageMap.set(k, new Uint8Array(bytes as any)); return { data: { path }, error: null }
    },
    async download(path: string) { const v = storageMap.get(`${bucket}/${path}`); return v ? { data: new Blob([v]), error: null } : { data: null, error: { message: 'Object not found' } } },
    async remove(paths: string[]) { paths.forEach(p => storageMap.delete(`${bucket}/${p}`)); return { data: [], error: null } },
    async createSignedUrl(path: string, _s: number) { return storageMap.has(`${bucket}/${path}`) ? { data: { signedUrl: `https://storage.test/${bucket}/${path}` }, error: null } : { data: null, error: { message: 'Object not found' } } },
  }
}
export function createClient(_u: string, _k: string, _o?: any) {
  return { from: (t: string) => new Builder(t), rpc, storage: { from: storage }, auth: { getUser: async () => ({ data: { user: null }, error: { message: 'no user in test' } }) } }
}
