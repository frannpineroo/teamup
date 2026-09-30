//go:build windows

package agentcli

import "context"

// run reports nothing installed: the embedded terminal is not available on Windows yet.
func (d *Detector) run(context.Context) (map[string]bool, error) {
	return map[string]bool{}, nil
}
