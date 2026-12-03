package aws

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"
)

var emulatorDialOnce sync.Once

// EmulatorHTTPTLSConfig sends HTTP calls for *.amazonaws.com hosts (execute-api
// invoke URLs) to the emulator, which serves the API Gateway data plane by Host
// header. It returns the TLS config to pass to the terratest http helpers, or
// nil when the tests do not run against the emulator.
func EmulatorHTTPTLSConfig(t *testing.T) *tls.Config {
	if !IsEmulator() {
		return nil
	}
	endpoint, err := url.Parse(os.Getenv("AWS_ENDPOINT_URL"))
	require.NoError(t, err)
	emulatorAddr := endpoint.Host
	emulatorDialOnce.Do(func() {
		tr := http.DefaultTransport.(*http.Transport)
		dialer := &net.Dialer{}
		proxy := tr.Proxy
		tr.Proxy = func(r *http.Request) (*url.URL, error) {
			if strings.HasSuffix(r.URL.Hostname(), ".amazonaws.com") {
				return nil, nil
			}
			return proxy(r)
		}
		tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, _, _ := net.SplitHostPort(addr)
			if strings.HasSuffix(host, ".amazonaws.com") {
				addr = emulatorAddr
			}
			return dialer.DialContext(ctx, network, addr)
		}
	})
	pool := x509.NewCertPool()
	if bundle := os.Getenv("AWS_CA_BUNDLE"); bundle != "" {
		pem, err := os.ReadFile(bundle)
		require.NoError(t, err)
		pool.AppendCertsFromPEM(pem)
	}
	return &tls.Config{RootCAs: pool, ServerName: endpoint.Hostname()}
}
