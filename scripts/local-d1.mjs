// Base D1 de mentira sobre SQLite de Node (node:sqlite), para correr y probar
// las Pages Functions en la compu sin instalar nada.
import { DatabaseSync } from 'node:sqlite';

function clean(params) {
  return params.map(v => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));
}

class LocalStatement {
  constructor(sqlite, sql, params = []) {
    this.sqlite = sqlite;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new LocalStatement(this.sqlite, this.sql, clean(params));
  }

  isQuery() {
    return /^\s*(SELECT|PRAGMA|WITH)/i.test(this.sql);
  }

  async first(column) {
    const row = this.sqlite.prepare(this.sql).get(...this.params);
    if (!row) return null;
    const plain = { ...row };
    return column ? plain[column] : plain;
  }

  async all() {
    const rows = this.sqlite.prepare(this.sql).all(...this.params).map(r => ({ ...r }));
    return { results: rows, success: true, meta: {} };
  }

  async run() {
    const info = this.sqlite.prepare(this.sql).run(...this.params);
    return { results: [], success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
  }

  async exec() {
    return this.isQuery() ? this.all() : this.run();
  }
}

export class LocalD1 {
  constructor(file = ':memory:') {
    this.sqlite = new DatabaseSync(file);
  }

  prepare(sql) {
    return new LocalStatement(this.sqlite, sql);
  }

  async batch(statements) {
    const out = [];
    this.sqlite.exec('BEGIN');
    try {
      for (const st of statements) out.push(await st.exec());
      this.sqlite.exec('COMMIT');
    } catch (err) {
      this.sqlite.exec('ROLLBACK');
      throw err;
    }
    return out;
  }
}
