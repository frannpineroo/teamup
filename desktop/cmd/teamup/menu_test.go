package main

import (
	"slices"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestAppMenuHasNoCloseWindow(t *testing.T) {
	for _, role := range []application.Role{application.FileMenu, application.CloseWindow, application.HelpMenu} {
		if slices.Contains(menuRoles, role) {
			t.Errorf("app menu includes forbidden role %v", role)
		}
	}
	for _, role := range []application.Role{application.AppMenu, application.EditMenu, application.ViewMenu, application.WindowMenu} {
		if !slices.Contains(menuRoles, role) {
			t.Errorf("app menu is missing required role %v", role)
		}
	}
}
