package crypto

import (
	"bytes"
	"errors"
	"testing"
)

func TestCipherRoundTripAndTamper(t *testing.T) {
	c, err := NewCipher(bytes.Repeat([]byte{1}, 32))
	if err != nil {
		t.Fatal(err)
	}
	sealed, err := c.EncryptString("provider-token")
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(sealed, []byte("provider-token")) {
		t.Fatal("ciphertext contains the plaintext")
	}
	again, _ := c.EncryptString("provider-token")
	if bytes.Equal(sealed, again) {
		t.Fatal("nonce reuse: identical ciphertexts")
	}
	if plain, err := c.DecryptString(sealed); err != nil || plain != "provider-token" {
		t.Fatalf("decrypt = %q, %v", plain, err)
	}
	sealed[len(sealed)-1] ^= 0xff
	if _, err := c.Decrypt(sealed); err == nil {
		t.Fatal("tampered ciphertext decrypted")
	}
	if empty, err := c.Encrypt(nil); err != nil || empty != nil {
		t.Fatalf("empty plaintext = %v, %v", empty, err)
	}
	if _, err := NewCipher([]byte("short")); !errors.Is(err, ErrKeySize) {
		t.Fatalf("short key: %v", err)
	}
}

func TestRandomTokensAreUnique(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 100; i++ {
		tok, err := RandomToken(32)
		if err != nil || len(tok) != 43 || seen[tok] {
			t.Fatalf("token %q err %v", tok, err)
		}
		seen[tok] = true
	}
	if HashToken("a") == HashToken("b") || !ConstantTimeEqual(HashToken("a"), HashToken("a")) {
		t.Fatal("hash helpers broken")
	}
}
