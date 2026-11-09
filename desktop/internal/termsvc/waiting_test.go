package termsvc

import (
	"testing"
	"time"
)

const (
	testSilence = 5 * time.Second
	testMinWork = time.Second
)

var t0 = time.Date(2026, 11, 2, 12, 0, 0, 0, time.UTC)

func TestSilenceAfterWorkFires(t *testing.T) {
	tr := &turn{}
	tr.input([]byte("hola\r"), t0)
	for at := 100 * time.Millisecond; at <= 2*time.Second; at += 100 * time.Millisecond {
		tr.output([]byte("x"), t0.Add(at))
	}
	if tr.silent(t0.Add(6*time.Second), testSilence, testMinWork) {
		t.Fatal("fired before 5 s of silence")
	}
	if !tr.silent(t0.Add(7*time.Second), testSilence, testMinWork) {
		t.Fatal("did not fire after the work and 5 s of silence")
	}
}

func TestTypingWithoutSendingDoesNotFire(t *testing.T) {
	tr := &turn{}
	for i, key := range []string{"h", "o", "l"} {
		at := t0.Add(time.Duration(i) * 300 * time.Millisecond)
		tr.input([]byte(key), at)
		tr.output([]byte(key), at.Add(50*time.Millisecond))
	}
	if tr.silent(t0.Add(11*time.Second), testSilence, testMinWork) {
		t.Fatal("the echo of typing counted as work")
	}
}

func TestSingleKeyAnswerRearms(t *testing.T) {
	tr := &turn{}
	tr.input([]byte("1"), t0)
	for at := time.Second; at <= 3*time.Second; at += time.Second {
		tr.output([]byte("x"), t0.Add(at))
	}
	if !tr.silent(t0.Add(8*time.Second), testSilence, testMinWork) {
		t.Fatal("a one-key answer did not rearm the turn")
	}
}

func TestOneNoticePerTurn(t *testing.T) {
	tr := &turn{}
	tr.input([]byte("hola\r"), t0)
	tr.output([]byte("x"), t0.Add(2*time.Second))
	if !tr.silent(t0.Add(7*time.Second), testSilence, testMinWork) {
		t.Fatal("first notice did not fire")
	}
	tr.armed = false // what the service does once it has emitted
	tr.output([]byte("x"), t0.Add(8*time.Second))
	if tr.silent(t0.Add(20*time.Second), testSilence, testMinWork) {
		t.Fatal("second notice in the same turn")
	}
}

func TestTerminalReportsDoNotArm(t *testing.T) {
	for _, report := range []string{"\x1b[I", "\x1b[O", "\x1b[Mabc", "\x1b[<0;10;5M", "\x1b[12;40R", "\x1b[?1;2c", "\x1b]10;rgb:ff/ff/ff\x07", "\x1b[I\x1b[O",
		"\x1b[?2004;2$y", "\x1b[0n", "\x1b[?12;40R", "\x1b[8;24;80t"} {
		tr := &turn{}
		tr.input([]byte(report), t0)
		tr.output([]byte("x"), t0.Add(2*time.Second))
		if tr.silent(t0.Add(7*time.Second), testSilence, testMinWork) {
			t.Fatalf("report %q armed the turn", report)
		}
	}
}

func TestKeysThatLookLikeEscapesArm(t *testing.T) {
	for _, key := range []string{"\x1b[A", "\r", "\x03", "\x1b"} {
		tr := &turn{}
		tr.input([]byte(key), t0)
		if !tr.armed {
			t.Fatalf("key %q did not arm the turn", key)
		}
	}
}

func TestBellFiresWhenArmed(t *testing.T) {
	cases := []struct {
		name   string
		output string
		want   bool
	}{
		{"bell", "listo\a", true},
		{"title terminated by BEL", "\x1b]0;título\a", false},
		{"OSC 9", "\x1b]9;done\a", true},
		{"OSC 9 with ST", "\x1b]9;done\x1b\\", true},
		{"OSC 777", "\x1b]777;notify;a;b\a", true},
		{"OSC 9;4 is a progress bar", "\x1b]9;4;1;50\a", false},
		{"OSC 97 is not OSC 9", "\x1b]97;x\a", false},
	}
	for _, c := range cases {
		armed := &turn{armed: true}
		if got := armed.output([]byte(c.output), t0); got != c.want {
			t.Errorf("%s: got %v", c.name, got)
		}
	}
	if (&turn{}).output([]byte("listo\a"), t0) {
		t.Error("bell fired without being armed")
	}
}

func TestOSCSplitAcrossReads(t *testing.T) {
	tr := &turn{armed: true}
	if tr.output([]byte("\x1b]0;tít"), t0) || tr.output([]byte("ulo\a"), t0) {
		t.Fatal("the BEL ending a split title counted as a bell")
	}
	if tr.output([]byte("\x1b]9;do"), t0) {
		t.Fatal("fired before the OSC ended")
	}
	if !tr.output([]byte("ne\a"), t0) {
		t.Fatal("split OSC 9 did not fire")
	}
}

func TestAgentIsTheProgramNotAnArgument(t *testing.T) {
	agents := map[string]string{"claude": "Claude Code", "codex": "Codex"}
	for _, c := range []struct {
		argv []string
		want string
	}{
		{[]string{"claude"}, "Claude Code"},
		{[]string{"/Users/me/.local/bin/claude", "--resume"}, "Claude Code"},
		{[]string{"claude", "fix", "codex"}, "Claude Code"},
		{[]string{"node", "/opt/homebrew/bin/codex", "--yes"}, "Codex"},
		{[]string{"node", "--no-warnings", "/opt/homebrew/bin/codex"}, "Codex"},
		{[]string{"/bin/sh", "/tmp/claude"}, "Claude Code"},
		{[]string{"python3.12", "/usr/local/bin/claude"}, "Claude Code"},
		{[]string{"npm", "install", "-g", "@openai/codex"}, ""},
		{[]string{"node", "/usr/bin/npm", "install", "-g", "@openai/codex"}, ""},
		{[]string{"git", "clone", "https://github.com/openai/codex"}, ""},
		{[]string{"vim", "claude"}, ""},
		{[]string{"rg", "claude"}, ""},
		{[]string{"-zsh"}, ""},
		{[]string{"node"}, ""},
	} {
		got, ok := agentIn([][]string{c.argv}, agents)
		if got != c.want || ok != (c.want != "") {
			t.Errorf("%v: got %q, %v", c.argv, got, ok)
		}
	}
	if got, ok := agentIn([][]string{{"less"}, {"codex"}}, agents); !ok || got != "Codex" {
		t.Errorf("a pipeline: got %q, %v", got, ok)
	}
}

func TestBeganWorkAfterMinWork(t *testing.T) {
	tr := &turn{}
	tr.input([]byte("x"), t0)
	tr.output([]byte("echo"), t0.Add(500*time.Millisecond))
	if tr.beganWork(t0.Add(500*time.Millisecond), time.Second) {
		t.Fatal("echo counted")
	}
	tr.output([]byte("work"), t0.Add(1200*time.Millisecond))
	if !tr.beganWork(t0.Add(1200*time.Millisecond), time.Second) {
		t.Fatal("missing work")
	}
	if tr.beganWork(t0.Add(2*time.Second), time.Second) {
		t.Fatal("probed twice")
	}
}
func TestTypingIsNotWork(t *testing.T) {
	tr := &turn{}
	for at := time.Duration(0); at < 3*time.Second; at += 200 * time.Millisecond {
		tr.input([]byte("x"), t0.Add(at))
		tr.output([]byte("x"), t0.Add(at+10*time.Millisecond))
		if tr.beganWork(t0.Add(at+10*time.Millisecond), time.Second) {
			t.Fatal("typing counted")
		}
	}
}
func TestQuietOncePerSilence(t *testing.T) {
	tr := &turn{}
	tr.output([]byte("x"), t0)
	if !tr.quiet(t0.Add(5*time.Second), 5*time.Second) || tr.quiet(t0.Add(6*time.Second), 5*time.Second) {
		t.Fatal("quiet repeated")
	}
	tr.output([]byte("x"), t0.Add(7*time.Second))
	if !tr.quiet(t0.Add(12*time.Second), 5*time.Second) {
		t.Fatal("quiet not reset")
	}
}
