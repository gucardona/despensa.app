CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE sessions (
  token_hash BLOB PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
) WITHOUT ROWID;
CREATE INDEX sessions_user ON sessions(user_id);

-- single-use invite codes made by `despensa invite`; only the SHA-256 of the code is stored.
CREATE TABLE invite_codes (
  code_hash  BLOB PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  used_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE casas (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE casa_members (
  casa_id    INTEGER NOT NULL REFERENCES casas(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('owner','editor','reader')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (casa_id, user_id)
) WITHOUT ROWID;
CREATE INDEX casa_members_user ON casa_members(user_id);
CREATE UNIQUE INDEX casa_members_one_owner ON casa_members(casa_id) WHERE role = 'owner';

-- forecast_source is auto | consumption | diet, validated in Go.
CREATE TABLE casa_settings (
  casa_id         INTEGER PRIMARY KEY REFERENCES casas(id) ON DELETE CASCADE,
  period_days     INTEGER NOT NULL DEFAULT 7,
  forecast_source TEXT NOT NULL DEFAULT 'auto'
);

CREATE TABLE items (
  id              INTEGER PRIMARY KEY,
  casa_id         INTEGER NOT NULL REFERENCES casas(id) ON DELETE CASCADE,
  catalog_key     TEXT,
  name            TEXT NOT NULL,
  category        TEXT NOT NULL,
  measure         TEXT NOT NULL CHECK (measure IN ('mass','volume','count')),
  unit_name       TEXT NOT NULL,
  unit_content    INTEGER NOT NULL CHECK (unit_content > 0),
  weighed         INTEGER NOT NULL DEFAULT 0,
  yield_bp        INTEGER CHECK (yield_bp > 0),
  forecast_source TEXT, -- NULL = casa default | auto | consumption | diet
  note            TEXT NOT NULL DEFAULT '',
  archived_at     TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE UNIQUE INDEX items_active_name ON items (casa_id, name) WHERE archived_at IS NULL;

-- one shopping trip.
CREATE TABLE purchases (
  id         INTEGER PRIMARY KEY,
  casa_id    INTEGER NOT NULL REFERENCES casas(id) ON DELETE CASCADE,
  date       TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX purchases_casa_date ON purchases (casa_id, date);

-- origin is purchase | initial; end_reason is used | adjusted | discarded; both validated in Go.
CREATE TABLE units (
  id          INTEGER PRIMARY KEY,
  casa_id     INTEGER NOT NULL REFERENCES casas(id) ON DELETE CASCADE,
  item_id     INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  content     INTEGER NOT NULL CHECK (content > 0),
  origin      TEXT NOT NULL,
  purchase_id INTEGER REFERENCES purchases(id),
  created_op  TEXT NOT NULL,
  acquired_on TEXT NOT NULL,
  finished_on TEXT,
  finish_seq  INTEGER,
  finished_op TEXT,
  end_reason  TEXT,
  created_by  INTEGER NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX units_item ON units (item_id, finished_on, acquired_on);
CREATE INDEX units_casa ON units (casa_id);
CREATE INDEX units_purchase ON units (purchase_id);

CREATE TABLE list_entries (
  id         INTEGER PRIMARY KEY,
  casa_id    INTEGER NOT NULL REFERENCES casas(id) ON DELETE CASCADE,
  item_id    INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  quantity   INTEGER NOT NULL CHECK (quantity > 0),
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE UNIQUE INDEX list_entries_item ON list_entries (casa_id, item_id);
CREATE INDEX list_entries_item_id ON list_entries (item_id);

-- result is the JSON answer replayed for a repeated op_id.
CREATE TABLE ops (
  id          INTEGER PRIMARY KEY,
  casa_id     INTEGER NOT NULL REFERENCES casas(id) ON DELETE CASCADE,
  op_id       TEXT NOT NULL,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  kind        TEXT NOT NULL,
  occurred_on TEXT NOT NULL,
  result      TEXT NOT NULL,
  undone_at   TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE UNIQUE INDEX ops_op ON ops (casa_id, op_id);
CREATE INDEX ops_casa_created ON ops (casa_id, created_at);

CREATE TABLE meals (
  id       INTEGER PRIMARY KEY,
  casa_id  INTEGER NOT NULL REFERENCES casas(id) ON DELETE CASCADE,
  name     TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE INDEX meals_casa ON meals (casa_id, position);

CREATE TABLE diet_entries (
  id            INTEGER PRIMARY KEY,
  casa_id       INTEGER NOT NULL REFERENCES casas(id) ON DELETE CASCADE,
  meal_id       INTEGER NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
  item_id       INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  amount        INTEGER NOT NULL CHECK (amount > 0),
  days_per_week INTEGER NOT NULL DEFAULT 7 CHECK (days_per_week BETWEEN 1 AND 7)
);
CREATE UNIQUE INDEX diet_entries_meal_item ON diet_entries (meal_id, item_id);
CREATE INDEX diet_entries_item ON diet_entries (item_id);
CREATE INDEX diet_entries_casa ON diet_entries (casa_id);
