'use strict';

/**
 * Lightweight shim replacing better-sqlite3-multiple-ciphers inside the standalone
 * Node 24 SEA bundle, backed by Node 24's built-in node:sqlite (zero native .node addons).
 */
const { DatabaseSync } = require('node:sqlite');

class BetterSqliteShim {
  constructor(dbPath, options = {}) {
    this._db = new DatabaseSync(dbPath, { readOnly: Boolean(options && options.readonly) });
  }

  prepare(sql) {
    const stmt = this._db.prepare(sql);
    return {
      all(...args) {
        const params = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
        return stmt.all(...params);
      },
      get(...args) {
        const params = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
        return stmt.get(...params);
      },
      run(...args) {
        const params = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
        return stmt.run(...params);
      },
    };
  }

  close() {
    try {
      this._db.close();
    } catch {
      // ignore
    }
  }
}

module.exports = BetterSqliteShim;
module.exports.default = BetterSqliteShim;
