package api

import (
	"io/fs"
	"net/http"
	"path"
	"strings"
)

// spaHandler serves files from fsys; "/", "/index.html" and paths with no matching file get index.html
// without a redirect. The shell and the service worker are always revalidated, so a new release takes over
// on the next visit.
func spaHandler(fsys fs.FS) http.Handler {
	files := http.FileServerFS(fsys)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if p == "" {
			p = "index.html"
		}
		if info, err := fs.Stat(fsys, p); p == "index.html" || err != nil || info.IsDir() {
			// the app shell, always served as "/": the file server would answer /index.html with a redirect
			// to ./, which a service worker cannot hand to a navigation
			r2 := r.Clone(r.Context())
			r2.URL.Path = "/"
			w.Header().Set("Cache-Control", "no-cache")
			files.ServeHTTP(w, r2)
			return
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
