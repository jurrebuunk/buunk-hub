package safenet

import (
	"crypto/tls"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestPublicOnly(t *testing.T) {
	for _, a := range []string{"10.43.0.10:443", "192.168.1.1:443", "127.0.0.1:443", "169.254.169.254:443", "100.100.1.1:443", "[::1]:443", "[fd00::1]:443", "[::ffff:10.0.0.1]:443"} {
		if PublicOnly("tcp", a, nil) == nil {
			t.Errorf("%s allowed", a)
		}
	}
	for _, a := range []string{"104.16.1.1:443", "[2606:4700::1]:443"} {
		if err := PublicOnly("tcp", a, nil); err != nil {
			t.Errorf("%s refused: %v", a, err)
		}
	}
}

// Only the trusted names may be at a private address; any other name,
// including where a trusted site redirects to, stays public-only.
func TestClientTrusting(t *testing.T) {
	var srv *httptest.Server
	srv = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/away" {
			http.Redirect(w, r, "https://127.0.0.1:"+srv.URL[strings.LastIndex(srv.URL, ":")+1:]+"/", http.StatusFound)
			return
		}
		w.Write([]byte("ok"))
	}))
	defer srv.Close()
	port := srv.URL[strings.LastIndex(srv.URL, ":")+1:]
	c := ClientTrusting(2*time.Second, []string{"LocalHost"})
	// Only the dialling is under test, not the test server's certificate.
	c.Transport.(*http.Transport).TLSClientConfig = &tls.Config{InsecureSkipVerify: true}

	resp, err := c.Get("https://localhost:" + port + "/")
	if err != nil {
		t.Fatalf("trusted name refused: %v", err)
	}
	resp.Body.Close()
	for _, u := range []string{"https://127.0.0.1:" + port + "/", "https://localhost:" + port + "/away"} {
		if _, err := c.Get(u); err == nil || !strings.Contains(err.Error(), "not a public address") {
			t.Errorf("%s: want refused, got %v", u, err)
		}
	}
}
