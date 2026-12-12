package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

// testSPA is a built web app with the files the handler treats differently.
var testSPA = fstest.MapFS{
	"index.html":           {Data: []byte("<!doctype html><title>spa</title>")},
	"sw.js":                {Data: []byte("self.addEventListener('fetch', () => {});")},
	"assets/app-1.js":      {Data: []byte("console.log(1)")},
	"manifest.webmanifest": {Data: []byte("{}")},
}

// get serves path through spaHandler and returns the recorded response.
func get(t *testing.T, path string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	spaHandler(testSPA).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	return rec
}

// The service worker is never cached by the browser so new releases take over.
func TestServiceWorkerNoCache(t *testing.T) {
	t.Parallel()
	for _, path := range []string{"/sw.js", "/sw.js?v=abc1234"} {
		rec := get(t, path)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: status %d", path, rec.Code)
		}
		if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
			t.Errorf("%s: Cache-Control %q, want no-cache", path, got)
		}
		if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "javascript") {
			t.Errorf("%s: Content-Type %q, want JavaScript", path, ct)
		}
		if !strings.Contains(rec.Body.String(), "addEventListener") {
			t.Errorf("%s: body %q", path, rec.Body.String())
		}
	}
}

// TestSPAFiles checks that the app shell, its routes, the hashed assets and other public files still serve.
func TestSPAFiles(t *testing.T) {
	t.Parallel()
	tests := []struct {
		give      string
		wantBody  string
		wantCache string
	}{
		{give: "/", wantBody: "<title>spa</title>", wantCache: "no-cache"},
		{give: "/index.html", wantBody: "<title>spa</title>", wantCache: "no-cache"}, // no redirect to ./, which a service worker cannot use offline
		{give: "/em-casa", wantBody: "<title>spa</title>", wantCache: "no-cache"},
		{give: "/assets/app-1.js", wantBody: "console.log(1)", wantCache: "public, max-age=31536000, immutable"},
		{give: "/manifest.webmanifest", wantBody: "{}"},
	}
	for _, tt := range tests {
		rec := get(t, tt.give)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), tt.wantBody) {
			t.Errorf("%s: status %d, body %q", tt.give, rec.Code, rec.Body.String())
		}
		if got := rec.Header().Get("Cache-Control"); got != tt.wantCache {
			t.Errorf("%s: Cache-Control %q, want %q", tt.give, got, tt.wantCache)
		}
	}
}
