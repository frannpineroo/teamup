package domain

// ThreadViewer carries everything the visibility rule needs about the caller. It is
// assembled server-side; nothing in it comes from the request body.
type ThreadViewer struct {
	UserID           string
	WorkspaceMember  bool
	OrgRole          OrgRole
	OrgHasMembership bool
	LicenseKind      LicenseKind
}

// CanSeeThread implements the rule from shared/entities.md verbatim:
//
//	visible(thread, user) :=
//	     thread.visibility = 'org'
//	  or (thread.visibility = 'team' and user is a member of thread.workspace)
//	  or user is a thread participant
//	  or (org.license_kind = 'enterprise' and user has org role owner|admin)
//
// The enterprise clause is deliberately narrower than the prototype's `canSeeChat`, which
// let every member of an enterprise org read every private chat. A paid tier is not a
// reason for every colleague to read private chats, so only owners and admins qualify.
//
// isParticipant is passed in rather than looked up here so the rule stays a pure function
// and both stores can feed it from their own participant index.
func CanSeeThread(t *Thread, v ThreadViewer, isParticipant bool) bool {
	if t == nil {
		return false
	}
	switch {
	case t.Visibility == VisibilityOrg:
		return true
	case t.Visibility == VisibilityTeam && v.WorkspaceMember:
		return true
	case isParticipant:
		return true
	case v.LicenseKind == LicenseEnterprise && v.OrgHasMembership && v.OrgRole.CanAdmin():
		return true
	}
	return false
}
