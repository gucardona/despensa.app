// Package config reads the server settings from DESPENSA_* environment variables.
package config

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

const minInviteCodeLen = 8

// Config holds the server settings, read once at startup by Load.
type Config struct {
	Addr         string
	DBPath       string
	BackupDir    string
	BackupKeep   int
	Location     *time.Location
	CookieSecure bool
	Dev          bool
	// InviteCode, when set, is required to sign up once the database has users.
	InviteCode string
}

// Load reads the configuration from getenv (os.Getenv in production) and fails early on invalid values.
func Load(getenv func(string) string) (Config, error) {
	c := Config{
		Addr:      or(getenv("DESPENSA_ADDR"), ":8002"),
		DBPath:    or(getenv("DESPENSA_DB_PATH"), "./data/despensa.db"),
		BackupDir: or(getenv("DESPENSA_BACKUP_DIR"), "./data/backups"),
	}

	keep, err := strconv.Atoi(or(getenv("DESPENSA_BACKUP_KEEP"), "14"))
	if err != nil || keep < 1 {
		return Config{}, fmt.Errorf("invalid DESPENSA_BACKUP_KEEP: %q", getenv("DESPENSA_BACKUP_KEEP"))
	}
	c.BackupKeep = keep

	c.Location, err = time.LoadLocation(or(getenv("DESPENSA_TZ"), "America/Sao_Paulo"))
	if err != nil {
		return Config{}, fmt.Errorf("invalid DESPENSA_TZ: %w", err)
	}
	if c.CookieSecure, err = parseBool("DESPENSA_COOKIE_SECURE", getenv, true); err != nil {
		return Config{}, err
	}
	if c.Dev, err = parseBool("DESPENSA_DEV", getenv, false); err != nil {
		return Config{}, err
	}
	c.InviteCode = strings.TrimSpace(getenv("DESPENSA_INVITE_CODE"))
	if c.InviteCode != "" && len(c.InviteCode) < minInviteCodeLen {
		return Config{}, fmt.Errorf("invalid DESPENSA_INVITE_CODE: use at least %d characters", minInviteCodeLen)
	}
	return c, nil
}

// or returns v, or def when v is empty.
func or(v, def string) string {
	if v == "" {
		return def
	}
	return v
}

// parseBool reads the environment variable key as a boolean, returning def when it is unset.
func parseBool(key string, getenv func(string) string, def bool) (bool, error) {
	v := getenv(key)
	if v == "" {
		return def, nil
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return false, fmt.Errorf("invalid %s: %q", key, v)
	}
	return b, nil
}
