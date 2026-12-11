package api

import (
	"io/fs"
	"net/http"
	"path"
	"strings"
)

// spaHandler serves files from fsys; paths with no matching file get index.html. The service worker is
// always revalidated, so a new release takes over on the next visit.
func spaHandler(fsys fs.FS) http.Handler {
	files := http.FileServerFS(fsys)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if p == "" {
			p = "index.html"
		}
		if info, err := fs.Stat(fsys, p); err != nil || info.IsDir() {
			if p != "index.html" {
				r2 := r.Clone(r.Context())
				r2.URL.Path = "/"
				w.Header().Set("Cache-Control", "no-cache")
				files.ServeHTTP(w, r2)
				return
			}
		}
		switch {
		case strings.HasPrefix(p, "assets/"): // Vite's hashed files
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		case p == "sw.js":
			w.Header().Set("Cache-Control", "no-cache")
		}
		files.ServeHTTP(w, r)
	})
}
