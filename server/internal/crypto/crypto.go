// Package crypto holds the small set of primitives the server needs: AES-GCM for
// provider tokens at rest, SHA-256 for refresh/invitation token hashing, and random
// token generation.
package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
)

// ErrKeySize is returned when a key is not the 32 bytes AES-256-GCM requires.
var ErrKeySize = errors.New("crypto: encryption key must be 32 bytes")

// Cipher encrypts and decrypts provider tokens with AES-256-GCM. The nonce is prepended
// to the ciphertext, so the stored bytea is self-describing.
type Cipher struct {
	aead cipher.AEAD
}

func NewCipher(key []byte) (*Cipher, error) {
	if len(key) != 32 {
		return nil, fmt.Errorf("%w, got %d", ErrKeySize, len(key))
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("crypto: new aes cipher: %w", err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("crypto: new gcm: %w", err)
	}
	return &Cipher{aead: aead}, nil
}

// Encrypt returns nonce||ciphertext. An empty plaintext encrypts to nil so callers can
// store SQL NULL for "no token".
func (c *Cipher) Encrypt(plaintext []byte) ([]byte, error) {
	if len(plaintext) == 0 {
		return nil, nil
	}
	nonce := make([]byte, c.aead.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, fmt.Errorf("crypto: read nonce: %w", err)
	}
	return c.aead.Seal(nonce, nonce, plaintext, nil), nil
}

// EncryptString is the common case for OAuth tokens.
func (c *Cipher) EncryptString(s string) ([]byte, error) { return c.Encrypt([]byte(s)) }

func (c *Cipher) Decrypt(sealed []byte) ([]byte, error) {
	if len(sealed) == 0 {
		return nil, nil
	}
	n := c.aead.NonceSize()
	if len(sealed) < n {
		return nil, errors.New("crypto: ciphertext shorter than nonce")
	}
	plaintext, err := c.aead.Open(nil, sealed[:n], sealed[n:], nil)
	if err != nil {
		return nil, fmt.Errorf("crypto: open: %w", err)
	}
	return plaintext, nil
}

func (c *Cipher) DecryptString(sealed []byte) (string, error) {
	b, err := c.Decrypt(sealed)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

// HashToken is the one-way function used for refresh tokens, invitation tokens and OAuth
// auth codes. Those values are 256 bits of entropy from a CSPRNG, so a plain SHA-256 is
// appropriate: there is nothing to brute force and no need for a slow KDF.
func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// ConstantTimeEqual compares two hex digests without leaking a timing signal.
func ConstantTimeEqual(a, b string) bool {
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

// RandomToken returns n bytes of CSPRNG output as raw-URL base64, suitable for refresh
// tokens (n=32), invitation tokens and OAuth auth codes.
func RandomToken(n int) (string, error) {
	b := make([]byte, n)
	if _, err := io.ReadFull(rand.Reader, b); err != nil {
		return "", fmt.Errorf("crypto: read random: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// RandomID returns a short opaque identifier for server-generated rows.
func RandomID(prefix string) (string, error) {
	tok, err := RandomToken(12)
	if err != nil {
		return "", err
	}
	if prefix == "" {
		return tok, nil
	}
	return prefix + "_" + tok, nil
}
