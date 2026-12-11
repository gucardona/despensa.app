package catalog

import "testing"

// TestFold checks case, accent and whitespace normalisation.
func TestFold(t *testing.T) {
	if got := Fold("  Feijão  Preto "); got != "feijao preto" {
		t.Errorf("got %q", got)
	}
	if got := Fold("AÇÚCAR"); got != "acucar" {
		t.Errorf("got %q", got)
	}
}
