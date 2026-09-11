package memstore_test

import (
	"testing"

	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/store/memstore"
	"github.com/frannpineroo/teamup/server/internal/store/storetest"
)

func TestContract(t *testing.T) {
	storetest.Run(t, func(*testing.T) store.Store { return memstore.New() })
}
