package main

import "github.com/wailsapp/wails/v3/pkg/application"

var menuRoles = []application.Role{
	application.AppMenu,
	application.EditMenu,
	application.ViewMenu,
	application.WindowMenu,
}

func appMenu() *application.Menu {
	menu := application.NewMenu()
	for _, role := range menuRoles {
		menu.AddRole(role)
	}
	return menu
}
