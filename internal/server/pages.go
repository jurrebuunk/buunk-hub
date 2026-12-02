package server

import (
	"context"
	"errors"
	"net/http"
	"net/url"

	"github.com/jurrebuunk/buunk-hub/internal/auth"
	"github.com/jurrebuunk/buunk-hub/internal/pages"
)

// Pages keeps people's own pages (internal/pages); every call is for one
// person.
type Pages interface {
	List(ctx context.Context, sub string) ([]pages.Page, error)
	Get(ctx context.Context, sub string, id int64) (pages.Page, error)
	Add(ctx context.Context, sub string, p pages.Page) (pages.Page, error)
	Update(ctx context.Context, sub string, p pages.Page) error
	Delete(ctx context.Context, sub string, id int64) error
	Reorder(ctx context.Context, sub string, ids []int64) error
}

// Framing asks a site whether it answers and lets the hub frame it.
type Framing interface {
	Inspect(ctx context.Context, address string) pages.Site
}

type pagesAPI struct {
	pages   Pages
	framing Framing
	icons   Favicons
	hub     *url.URL
	fail    func(w http.ResponseWriter, what string, err error)
}

func (a *pagesAPI) list(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	ps, err := a.pages.List(r.Context(), id.User.Sub)
	if err != nil {
		a.fail(w, "list pages", err)
		return
	}
	writeJSON(w, ps)
}

func (a *pagesAPI) get(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	n, ok := linkID(r)
	if !ok {
		apiError(w, http.StatusNotFound, "not-found")
		return
	}
	switch p, err := a.pages.Get(r.Context(), id.User.Sub, n); {
	case errors.Is(err, pages.ErrNotFound):
		apiError(w, http.StatusNotFound, "not-found")
	case err != nil:
		a.fail(w, "get page", err)
	default:
		writeJSON(w, p)
	}
}

// pageInput is a new or edited page: a link plus where it opens.
type pageInput struct {
	linkInput
	NewTab bool `json:"newTab"`
}

// input reads and cleans {title, url, newTab}; false when it answered
// already.
func (a *pagesAPI) input(w http.ResponseWriter, r *http.Request) (pageInput, bool) {
	var in pageInput
	if readJSON(r, &in) != nil {
		apiError(w, http.StatusBadRequest, "bad-request")
		return in, false
	}
	title, address, err := pages.Clean(in.Title, in.URL, a.hub)
	if err != nil {
		apiError(w, http.StatusUnprocessableEntity, "invalid-page")
		return in, false
	}
	in.Title, in.URL = title, address
	return in, true
}

func (a *pagesAPI) add(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	in, ok := a.input(w, r)
	if !ok {
		return
	}
	site := a.framing.Inspect(r.Context(), in.URL)
	if site.Status == pages.SiteUnreachable {
		apiError(w, http.StatusUnprocessableEntity, "unreachable")
		return
	}
	// A site that refuses framing can only open in a new tab.
	p := pages.Page{Title: in.Title, URL: in.URL, Refused: site.Refused, NewTab: in.NewTab || site.Refused != ""}
	p, err := a.pages.Add(r.Context(), id.User.Sub, p)
	if errors.Is(err, pages.ErrTooMany) {
		apiError(w, http.StatusUnprocessableEntity, "too-many-pages")
		return
	}
	if err != nil {
		a.fail(w, "add page", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	writeJSON(w, p)
}

// update changes a page's title, address or where it opens; a new address
// is checked for framing again.
func (a *pagesAPI) update(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	n, ok := linkID(r)
	if !ok {
		apiError(w, http.StatusBadRequest, "bad-request")
		return
	}
	in, ok := a.input(w, r)
	if !ok {
		return
	}
	p, err := a.pages.Get(r.Context(), id.User.Sub, n)
	if errors.Is(err, pages.ErrNotFound) {
		apiError(w, http.StatusNotFound, "not-found")
		return
	}
	if err != nil {
		a.fail(w, "get page", err)
		return
	}
	if in.URL != p.URL {
		site := a.framing.Inspect(r.Context(), in.URL)
		if site.Status == pages.SiteUnreachable {
			apiError(w, http.StatusUnprocessableEntity, "unreachable")
			return
		}
		p.Refused = site.Refused
	}
	p.Title, p.URL, p.NewTab = in.Title, in.URL, in.NewTab || p.Refused != ""
	switch err := a.pages.Update(r.Context(), id.User.Sub, p); {
	case errors.Is(err, pages.ErrNotFound):
		apiError(w, http.StatusNotFound, "not-found")
	case err != nil:
		a.fail(w, "update page", err)
	default:
		writeJSON(w, p)
	}
}

// check asks a site before it's saved, so the New page dialog can say
// whether it answers and may show inside the hub: {url} → pages.Site.
func (a *pagesAPI) check(w http.ResponseWriter, r *http.Request) {
	var in struct {
		URL string `json:"url"`
	}
	if readJSON(r, &in) != nil {
		apiError(w, http.StatusBadRequest, "bad-request")
		return
	}
	address, err := pages.CleanAddress(in.URL, a.hub)
	if err != nil {
		apiError(w, http.StatusUnprocessableEntity, "invalid-page")
		return
	}
	writeJSON(w, a.framing.Inspect(r.Context(), address))
}

func (a *pagesAPI) delete(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	n, ok := linkID(r)
	if !ok {
		apiError(w, http.StatusBadRequest, "bad-request")
		return
	}
	switch err := a.pages.Delete(r.Context(), id.User.Sub, n); {
	case errors.Is(err, pages.ErrNotFound):
		apiError(w, http.StatusNotFound, "not-found")
	case err != nil:
		a.fail(w, "delete page", err)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (a *pagesAPI) reorder(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	var in struct {
		IDs []int64 `json:"ids"`
	}
	if readJSON(r, &in) != nil {
		apiError(w, http.StatusBadRequest, "bad-request")
		return
	}
	switch err := a.pages.Reorder(r.Context(), id.User.Sub, in.IDs); {
	case errors.Is(err, pages.ErrOrder):
		apiError(w, http.StatusConflict, "order")
	case err != nil:
		a.fail(w, "reorder pages", err)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

// favicon serves the icon of the site one of the person's own pages shows
// (its origin); 404 when it has none or the page isn't theirs.
func (a *pagesAPI) favicon(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	n, ok := linkID(r)
	if !ok {
		http.NotFound(w, r)
		return
	}
	p, err := a.pages.Get(r.Context(), id.User.Sub, n)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	u, err := url.Parse(p.URL)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	serveIcon(w, r, a.icons, (&url.URL{Scheme: u.Scheme, Host: u.Host}).String())
}
