package auth

import (
	"errors"
	"sync"

	"github.com/zalando/go-keyring"
)

// Keychain stores the single refresh token of this device.
type Keychain interface {
	// Get returns ErrNoToken when nothing is stored.
	Get() (string, error)
	Set(token string) error
	// Delete succeeds when nothing is stored.
	Delete() error
}

const keychainService = "teamup"

type osKeychain struct {
	account string
}

// NewOSKeychain stores the token in the OS keychain under service "teamup", one entry per
// server so a dev and a production server do not overwrite each other.
func NewOSKeychain(serverURL string) Keychain {
	return osKeychain{account: serverURL}
}

func (k osKeychain) Get() (string, error) {
	token, err := keyring.Get(keychainService, k.account)
	if errors.Is(err, keyring.ErrNotFound) {
		return "", ErrNoToken
	}
	return token, err
}

func (k osKeychain) Set(token string) error {
	return keyring.Set(keychainService, k.account, token)
}

func (k osKeychain) Delete() error {
	err := keyring.Delete(keychainService, k.account)
	if errors.Is(err, keyring.ErrNotFound) {
		return nil
	}
	return err
}

// MemKeychain is an in-memory Keychain for tests.
type MemKeychain struct {
	mu    sync.Mutex
	token string
}

func (k *MemKeychain) Get() (string, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.token == "" {
		return "", ErrNoToken
	}
	return k.token, nil
}

func (k *MemKeychain) Set(token string) error {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.token = token
	return nil
}

func (k *MemKeychain) Delete() error {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.token = ""
	return nil
}
