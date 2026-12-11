package db

import (
	"context"
	"database/sql"
	"despensa/internal/testutil"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func openTemp(t *testing.T) *sql.DB {
	t.Helper()
	d, err := Open(filepath.Join(testutil.TempDir(t), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	return d
}

func mustExec(t *testing.T, d *sql.DB, q string) {
	t.Helper()
	if _, err := d.Exec(q); err != nil {
		t.Fatalf("%s: %v", q, err)
	}
}

func TestPragmasOnEveryConnection(t *testing.T) {
	d := openTemp(t)
	ctx := context.Background()
	var conns []*sql.Conn
	for i := 0; i < 3; i++ {
		c, err := d.Conn(ctx)
		if err != nil {
			t.Fatal(err)
		}
		conns = append(conns, c)
	}
	for i, c := range conns {
		var fk, timeout int
		if err := c.QueryRowContext(ctx, `PRAGMA foreign_keys`).Scan(&fk); err != nil {
			t.Fatal(err)
		}
		if err := c.QueryRowContext(ctx, `PRAGMA busy_timeout`).Scan(&timeout); err != nil {
			t.Fatal(err)
		}
		if fk != 1 || timeout != 5000 {
			t.Errorf("conn %d: foreign_keys=%d busy_timeout=%d", i, fk, timeout)
		}
		_ = c.Close()
	}
}

func TestDeleteCasaCascades(t *testing.T) {
	d := openTemp(t)
	mustExec(t, d, `INSERT INTO users (id, name, email, password_hash) VALUES (1, 'A', 'a@x', 'h')`)
	mustExec(t, d, `INSERT INTO casas (id, name) VALUES (1, 'W')`)
	mustExec(t, d, `INSERT INTO casa_members (casa_id, user_id, role) VALUES (1, 1, 'owner')`)
	mustExec(t, d, `DELETE FROM casas WHERE id = 1`)
	for _, table := range []string{"casa_members"} {
		var n int
		_ = d.QueryRow(`SELECT COUNT(*) FROM ` + table).Scan(&n)
		if n != 0 {
			t.Errorf("%s: %d rows after deleting the casa", table, n)
		}
	}
}

func TestOneOwnerPerCasa(t *testing.T) {
	d := openTemp(t)
	mustExec(t, d, `INSERT INTO users (id, name, email, password_hash) VALUES (1,'A','a@x','h'), (2,'B','b@x','h')`)
	mustExec(t, d, `INSERT INTO casas (id, name) VALUES (1, 'W')`)
	mustExec(t, d, `INSERT INTO casa_members (casa_id, user_id, role) VALUES (1, 1, 'owner')`)
	if _, err := d.Exec(`INSERT INTO casa_members (casa_id, user_id, role) VALUES (1, 2, 'owner')`); err == nil {
		t.Fatal("a second owner should violate the unique index")
	}
}

func TestOpenFailsWhenParentIsAFile(t *testing.T) {
	file := filepath.Join(testutil.TempDir(t), "arquivo")
	if err := os.WriteFile(file, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(filepath.Join(file, "sub", "g.db")); err == nil {
		t.Fatal("should fail when the parent directory is a file")
	}
}

func TestOpenFailsOnACorruptFile(t *testing.T) {
	path := filepath.Join(testutil.TempDir(t), "t.db")
	if err := os.WriteFile(path, []byte("this is not a sqlite database, it is just text garbage with more than a hundred bytes to get past the header..........."), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(path); err == nil {
		t.Fatal("a corrupt file should fail on open")
	}
}

func TestOpenCreatesBaselineSchema(t *testing.T) {
	d := openTemp(t)
	for _, table := range []string{"users", "sessions", "invite_codes", "casas", "casa_members"} {
		var n int
		_ = d.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?`, table).Scan(&n)
		if n != 1 {
			t.Errorf("table %s missing", table)
		}
	}
	var tables int
	_ = d.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`).Scan(&tables)
	if tables != 13 {
		t.Errorf("%d tables, want the 13 of the baseline", tables)
	}
	var v int
	_ = d.QueryRow(`PRAGMA user_version`).Scan(&v)
	if v != latestVersion() || v != 1 {
		t.Errorf("user_version = %d, want latest %d (1)", v, latestVersion())
	}
	for _, col := range []string{"splits_by_default", "default_share_bp", "default_payment_method_id"} {
		var n int
		_ = d.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('casa_members') WHERE name = ?`, col).Scan(&n)
		if n != 0 {
			t.Errorf("casa_members.%s should not exist", col)
		}
	}
}

func TestOpenRefusesUnknownSchemaVersion(t *testing.T) {
	for _, bad := range []int{latestVersion() + 1, latestVersion() + 5} {
		path := filepath.Join(testutil.TempDir(t), "t.db")
		raw, err := sql.Open("sqlite", path)
		if err != nil {
			t.Fatal(err)
		}
		mustExec(t, raw, `CREATE TABLE marker (x INTEGER)`)
		mustExec(t, raw, fmt.Sprintf(`PRAGMA user_version = %d`, bad))
		_ = raw.Close()

		_, err = Open(path)
		if err == nil || !strings.Contains(err.Error(), fmt.Sprintf("database is at schema version %d, this binary knows versions %d to %d", bad, baseVersion, latestVersion())) {
			t.Fatalf("v%d: want a schema version error, got %v", bad, err)
		}
		raw, err = sql.Open("sqlite", path)
		if err != nil {
			t.Fatal(err)
		}
		var v, n int
		_ = raw.QueryRow(`PRAGMA user_version`).Scan(&v)
		_ = raw.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE name <> 'marker'`).Scan(&n)
		_ = raw.Close()
		if v != bad || n != 0 {
			t.Errorf("v%d database was modified: version %d, extra objects %d", bad, v, n)
		}
	}
}

func TestOpenIsIdempotent(t *testing.T) {
	path := filepath.Join(testutil.TempDir(t), "t.db")
	d, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	mustExec(t, d, `INSERT INTO users (id, name, email, password_hash) VALUES (1, 'A', 'a@x', 'h')`)
	_ = d.Close()
	d, err = Open(path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer func() { _ = d.Close() }()
	var n int
	_ = d.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&n)
	if n != 1 {
		t.Fatalf("users = %d after reopen, want 1", n)
	}
}

func TestFreshDatabaseMakesNoCopy(t *testing.T) {
	path := filepath.Join(testutil.TempDir(t), "t.db")
	d, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	_ = d.Close()
	if m, _ := filepath.Glob(path + ".pre-v*"); len(m) != 0 {
		t.Fatalf("a fresh database should not leave a pre-migration copy: %v", m)
	}
}

func TestInviteCodeUserDeletedKeepsTheCode(t *testing.T) {
	d := openTemp(t)
	mustExec(t, d, `INSERT INTO users (id, name, email, password_hash) VALUES (1, 'A', 'a@x', 'h')`)
	mustExec(t, d, `INSERT INTO invite_codes (code_hash, expires_at, used_at, used_by) VALUES (x'01', '2026-11-15T00:00:00Z', '2026-11-14T00:00:00Z', 1)`)
	mustExec(t, d, `DELETE FROM users WHERE id = 1`)
	var n int
	_ = d.QueryRow(`SELECT COUNT(*) FROM invite_codes WHERE used_by IS NULL AND used_at IS NOT NULL AND created_at <> ''`).Scan(&n)
	if n != 1 {
		t.Fatal("deleting the user should keep the used code, with used_by set to NULL")
	}
}

// TestSchemaV1Tables checks that a fresh database has every v1 table and user_version 1.
func TestSchemaV1Tables(t *testing.T) {
	d := openTemp(t)
	tables := []string{
		"users", "sessions", "invite_codes", "casas", "casa_members",
		"casa_settings", "items", "purchases", "units", "list_entries", "ops", "meals", "diet_entries",
	}
	for _, name := range tables {
		var n int
		if err := d.QueryRow(`SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?`, name).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 1 {
			t.Errorf("table %s: found %d, want 1", name, n)
		}
	}
	var v int
	if err := d.QueryRow(`PRAGMA user_version`).Scan(&v); err != nil {
		t.Fatal(err)
	}
	if v != 1 {
		t.Errorf("user_version = %d, want 1", v)
	}
}

// TestItemNameUniqueOnlyWhileActive checks that an archived item can share its name with a new one.
func TestItemNameUniqueOnlyWhileActive(t *testing.T) {
	d := openTemp(t)
	mustExec(t, d, `INSERT INTO casas (id, name) VALUES (1, 'W')`)
	const ins = `INSERT INTO items (casa_id, name, category, measure, unit_name, unit_content) VALUES (1, 'Arroz', 'Mercearia', 'mass', 'pacote', 5000)`
	mustExec(t, d, ins)
	if _, err := d.Exec(ins); err == nil || !strings.Contains(err.Error(), "UNIQUE") {
		t.Fatalf("second active Arroz: err = %v, want a unique violation", err)
	}
	mustExec(t, d, `UPDATE items SET archived_at = '2026-01-01T00:00:00Z' WHERE name = 'Arroz'`)
	mustExec(t, d, ins)
}
