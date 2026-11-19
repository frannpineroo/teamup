//go:build windows

package termsvc

import "time"

func (s *Service) Supported() bool { return false }

type proc struct{}

func start(string, string, int, int) (*proc, error) { return nil, ErrUnsupported }

func (p *proc) read([]byte) (int, error)   { return 0, ErrUnsupported }
func (p *proc) write([]byte) (int, error)  { return 0, ErrUnsupported }
func (p *proc) resize(int, int) error      { return ErrUnsupported }
func (p *proc) done() <-chan struct{}      { c := make(chan struct{}); close(c); return c }
func (p *proc) finished() <-chan struct{}  { c := make(chan struct{}); close(c); return c }
func (p *proc) wait() int                  { return -1 }
func (p *proc) busy() bool                 { return false }
func (p *proc) terminate(time.Duration)    {}
func (p *proc) foregroundArgs() [][]string { return nil }

func (p *proc) foregroundProcesses() ([][]string, error) { return nil, ErrUnsupported }
