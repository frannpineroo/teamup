package shell

import (
	"encoding/json"
	"fmt"
)

// BridgeFQN is the Wails binding prefix of bridge.Bridge methods.
const BridgeFQN = "github.com/frannpineroo/teamup/desktop/internal/bridge.Bridge."

// Methods is the BridgeApi method list the shim exposes on window.teamup.
var Methods = []string{"Session", "SignIn", "SignOut", "Snapshot", "Mutate", "PublishPresence",
	"AuthMethods", "EmailSend", "EmailVerify", "CancelSignIn", "SignedOutReason",
	"ListMyInvitations", "AcceptInvitationByID", "DeclineInvitation",
	"EditorList", "EditorOpen", "GitListFiles", "Typing", "Resume", "GitTree", "GitFile", "GitDiff", "GitStatus", "GitBranches", "GitHead",
	"OpenWorkspace", "PickWorkspaceFolder", "WorkspaceFolder", "CloneWorkspace", "ListMembers", "ListAgents", "CreateAgent", "Summaries", "AgentRunTarget",
	"CreateInvitation", "AcceptInvitation",
	"AgentSessions", "AgentSessionModified", "WorkspaceForDir", "TerminalResume", "TerminalSupported", "AgentCLIs", "TerminalOpen", "TerminalWrite", "TerminalResize", "TerminalClose", "TerminalList", "Notify",
	"UnseenAssignments", "SeeAssignment", "CheckAssignments",
	"WorktreeList", "WorktreeCreate", "WorktreeRename", "WorktreeLink", "WorktreeChanges", "WorktreeRemove", "WorktreeSelect",
	"GitSync", "GitFetch", "GitAllBranches", "GitRecentBranches", "GitSchema", "GitCheckout", "GitCreateBranch", "GitPull", "GitCommit", "GitPush", "GitCompare", "GitDefaultBase", "GitIsMerged",
	"CreateWorkspace", "UpdateWorkspace", "ListWorkspaceMembers", "ListInvitations", "RevokeInvitation",
	"RecentWorkspaces", "InspectFolder", "CloneTo", "LinkWorkspace", "CloseWorkspace",
	"UpdateMember", "RemoveMember", "DeleteWorkspace"}

// bridgeJS defines what frontend/src/client/bridgeClient.ts expects to find: window.teamup
// with one function per bound Go method, and window.wails.Events. Wails itself only
// serves its runtime as an ES module at /wails/runtime.js.
var bridgeJS = func() []byte {
	methods, err := json.Marshal(Methods)
	if err != nil {
		panic(err)
	}
	fqn, err := json.Marshal(BridgeFQN)
	if err != nil {
		panic(err)
	}
	return []byte(fmt.Sprintf(`import { Call, Events } from "/wails/runtime.js";
// The runtime already defines window.wails.Events as a getter; assigning over it throws.
if (!window.wails?.Events) window.wails = Object.assign(window.wails || {}, { Events });
const fqn = %s;
window.teamup = Object.fromEntries(
  %s.map((m) => [m, (...args) => Call.ByName(fqn + m, ...args)]),
);
`, fqn, methods))
}()
