// Package pgstore implements store.Store on Postgres with pgx/v5 and hand-written SQL that
// matches server/migrations. It is used whenever TEAMUP_DB_URL is set.
package pgstore

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// Store is the Postgres implementation. Create it with New.
type Store struct {
	pool *pgxpool.Pool
}

var _ store.Store = (*Store)(nil)

// New connects to Postgres and verifies the connection. It does not run migrations; see
// package migrations.
func New(ctx context.Context, databaseURL string) (*Store, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("pgstore: parse database url: %w", err)
	}
	cfg.AfterConnect = func(_ context.Context, conn *pgx.Conn) error {
		// Scan timestamptz as UTC so values serialise identically to the memstore.
		conn.TypeMap().RegisterType(&pgtype.Type{
			Name:  "timestamptz",
			OID:   pgtype.TimestamptzOID,
			Codec: &pgtype.TimestamptzCodec{ScanLocation: time.UTC},
		})
		return nil
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("pgstore: open pool: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("pgstore: ping: %w", err)
	}
	return &Store{pool: pool}, nil
}

// Pool exposes the connection pool, which the migrate and seed commands reuse.
func (s *Store) Pool() *pgxpool.Pool { return s.pool }

func (s *Store) Close() error {
	s.pool.Close()
	return nil
}

// querier is satisfied by both the pool and a transaction.
type querier interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// scanner is satisfied by pgx.Row and pgx.Rows.
type scanner interface {
	Scan(dest ...any) error
}

// wrap maps driver errors onto the store contract: no rows and foreign-key violations are
// ErrNotFound (the memstore reports a missing parent the same way), unique violations are
// ErrConflict.
func wrap(err error, format string, args ...any) error {
	if err == nil {
		return nil
	}
	msg := fmt.Sprintf(format, args...)
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("%s: %w", msg, store.ErrNotFound)
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch pgErr.Code {
		case "23505":
			return fmt.Errorf("%s: %s: %w", msg, pgErr.ConstraintName, store.ErrConflict)
		case "23503":
			return fmt.Errorf("%s: %s: %w", msg, pgErr.ConstraintName, store.ErrNotFound)
		}
	}
	return fmt.Errorf("%s: %w", msg, err)
}

// affected turns an update that matched no rows into ErrNotFound.
func affected(tag pgconn.CommandTag, err error, format string, args ...any) error {
	if err != nil {
		return wrap(err, format, args...)
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("%s: %w", fmt.Sprintf(format, args...), store.ErrNotFound)
	}
	return nil
}

// prefixed qualifies a column list with a table alias for joins.
func prefixed(alias, cols string) string {
	parts := strings.Split(cols, ",")
	for i, p := range parts {
		parts[i] = alias + "." + strings.TrimSpace(p)
	}
	return strings.Join(parts, ", ")
}

func collect[T any](rows pgx.Rows, scan func(scanner) (*T, error)) ([]T, error) {
	defer rows.Close()
	out := []T{}
	for rows.Next() {
		v, err := scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *v)
	}
	return out, rows.Err()
}

// --- users -----------------------------------------------------------------------

const userCols = `id, email, name, initials, title, avatar_url, created_at, updated_at`

func scanUser(r scanner) (*domain.User, error) {
	var u domain.User
	err := r.Scan(&u.ID, &u.Email, &u.Name, &u.Initials, &u.Title, &u.AvatarURL, &u.CreatedAt, &u.UpdatedAt)
	return &u, err
}

func (s *Store) CreateUser(ctx context.Context, u *domain.User) error {
	u.Email = strings.ToLower(u.Email)
	_, err := s.pool.Exec(ctx, `insert into users (`+userCols+`) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
		u.ID, u.Email, u.Name, u.Initials, u.Title, u.AvatarURL, u.CreatedAt, u.UpdatedAt)
	return wrap(err, "create user %q", u.ID)
}

func (s *Store) UpdateUser(ctx context.Context, u *domain.User) error {
	u.Email = strings.ToLower(u.Email)
	tag, err := s.pool.Exec(ctx,
		`update users set email = $2, name = $3, initials = $4, title = $5, avatar_url = $6, updated_at = $7 where id = $1`,
		u.ID, u.Email, u.Name, u.Initials, u.Title, u.AvatarURL, u.UpdatedAt)
	return affected(tag, err, "update user %q", u.ID)
}

func (s *Store) GetUser(ctx context.Context, id string) (*domain.User, error) {
	u, err := scanUser(s.pool.QueryRow(ctx, `select `+userCols+` from users where id = $1`, id))
	if err != nil {
		return nil, wrap(err, "user %q", id)
	}
	return u, nil
}

func (s *Store) GetUserByEmail(ctx context.Context, email string) (*domain.User, error) {
	u, err := scanUser(s.pool.QueryRow(ctx, `select `+userCols+` from users where email = lower($1)`, email))
	if err != nil {
		return nil, wrap(err, "user with email %q", email)
	}
	return u, nil
}

// --- identities ------------------------------------------------------------------

const identityCols = `id, user_id, provider, provider_user_id, provider_login, access_token_enc,
	refresh_token_enc, token_expires_at, scopes, created_at, updated_at`

func (s *Store) GetIdentity(ctx context.Context, p domain.Provider, providerUserID string) (*domain.Identity, error) {
	var id domain.Identity
	err := s.pool.QueryRow(ctx,
		`select `+identityCols+` from identities where provider = $1 and provider_user_id = $2`,
		p, providerUserID,
	).Scan(&id.ID, &id.UserID, &id.Provider, &id.ProviderUserID, &id.ProviderLogin, &id.AccessTokenEnc,
		&id.RefreshTokenEnc, &id.TokenExpiresAt, &id.Scopes, &id.CreatedAt, &id.UpdatedAt)
	if err != nil {
		return nil, wrap(err, "identity %s/%s", p, providerUserID)
	}
	return &id, nil
}

// UpsertIdentity keeps the existing row id and created_at on conflict, like the memstore.
func (s *Store) UpsertIdentity(ctx context.Context, id *domain.Identity) error {
	err := s.pool.QueryRow(ctx, `
		insert into identities (`+identityCols+`)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
		on conflict (provider, provider_user_id) do update set
			user_id = excluded.user_id,
			provider_login = excluded.provider_login,
			access_token_enc = excluded.access_token_enc,
			refresh_token_enc = excluded.refresh_token_enc,
			token_expires_at = excluded.token_expires_at,
			scopes = excluded.scopes,
			updated_at = excluded.updated_at
		returning id, created_at`,
		id.ID, id.UserID, id.Provider, id.ProviderUserID, id.ProviderLogin, id.AccessTokenEnc,
		id.RefreshTokenEnc, id.TokenExpiresAt, id.Scopes, id.CreatedAt, id.UpdatedAt,
	).Scan(&id.ID, &id.CreatedAt)
	return wrap(err, "upsert identity %s/%s", id.Provider, id.ProviderUserID)
}

// --- login sessions ---------------------------------------------------------------

const loginSessionCols = `id, provider, redirect_uri, client_state, code_challenge, auth_code_hash,
	user_id, consumed_at, expires_at, created_at`

func (s *Store) CreateLoginSession(ctx context.Context, ls *domain.LoginSession) error {
	_, err := s.pool.Exec(ctx, `insert into login_sessions (`+loginSessionCols+`)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
		ls.ID, ls.Provider, ls.RedirectURI, ls.ClientState, ls.CodeChallenge, ls.AuthCodeHash,
		ls.UserID, ls.ConsumedAt, ls.ExpiresAt, ls.CreatedAt)
	return wrap(err, "create login session %q", ls.ID)
}

func (s *Store) GetLoginSession(ctx context.Context, id string) (*domain.LoginSession, error) {
	var ls domain.LoginSession
	err := s.pool.QueryRow(ctx, `select `+loginSessionCols+` from login_sessions where id = $1`, id).Scan(
		&ls.ID, &ls.Provider, &ls.RedirectURI, &ls.ClientState, &ls.CodeChallenge, &ls.AuthCodeHash,
		&ls.UserID, &ls.ConsumedAt, &ls.ExpiresAt, &ls.CreatedAt)
	if err != nil {
		return nil, wrap(err, "login session %q", id)
	}
	return &ls, nil
}

func (s *Store) UpdateLoginSession(ctx context.Context, ls *domain.LoginSession) error {
	tag, err := s.pool.Exec(ctx, `update login_sessions
		set auth_code_hash = $2, user_id = $3, consumed_at = $4, expires_at = $5
		where id = $1`,
		ls.ID, ls.AuthCodeHash, ls.UserID, ls.ConsumedAt, ls.ExpiresAt)
	return affected(tag, err, "update login session %q", ls.ID)
}

func (s *Store) ConsumeLoginSession(ctx context.Context, id string, at time.Time) error {
	tag, err := s.pool.Exec(ctx,
		`update login_sessions set consumed_at = $2 where id = $1 and consumed_at is null`, id, at)
	if err != nil {
		return wrap(err, "consume login session %q", id)
	}
	if tag.RowsAffected() == 1 {
		return nil
	}
	return missingOrConflict(ctx, s.pool, `select exists (select 1 from login_sessions where id = $1)`, id,
		"consume login session %q", id)
}

// missingOrConflict explains why a guarded update matched nothing: the row is gone, or
// the guard (already consumed, already revoked) failed.
func missingOrConflict(ctx context.Context, q querier, existsSQL, id, format string, args ...any) error {
	var exists bool
	if err := q.QueryRow(ctx, existsSQL, id).Scan(&exists); err != nil {
		return wrap(err, format, args...)
	}
	if !exists {
		return fmt.Errorf("%s: %w", fmt.Sprintf(format, args...), store.ErrNotFound)
	}
	return fmt.Errorf("%s: %w", fmt.Sprintf(format, args...), store.ErrConflict)
}

// --- device sessions ----------------------------------------------------------------

const deviceSessionCols = `id, user_id, device_id, device_name, refresh_token_hash, user_agent,
	last_seen_at, expires_at, revoked_at, created_at`

func scanDeviceSession(r scanner) (*domain.DeviceSession, error) {
	var ds domain.DeviceSession
	err := r.Scan(&ds.ID, &ds.UserID, &ds.DeviceID, &ds.DeviceName, &ds.RefreshTokenHash, &ds.UserAgent,
		&ds.LastSeenAt, &ds.ExpiresAt, &ds.RevokedAt, &ds.CreatedAt)
	return &ds, err
}

func insertDeviceSession(ctx context.Context, q querier, ds *domain.DeviceSession) error {
	_, err := q.Exec(ctx, `insert into device_sessions (`+deviceSessionCols+`)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
		ds.ID, ds.UserID, ds.DeviceID, ds.DeviceName, ds.RefreshTokenHash, ds.UserAgent,
		ds.LastSeenAt, ds.ExpiresAt, ds.RevokedAt, ds.CreatedAt)
	return wrap(err, "create device session %q", ds.ID)
}

func (s *Store) CreateDeviceSession(ctx context.Context, ds *domain.DeviceSession) error {
	return insertDeviceSession(ctx, s.pool, ds)
}

func (s *Store) GetDeviceSession(ctx context.Context, id string) (*domain.DeviceSession, error) {
	ds, err := scanDeviceSession(s.pool.QueryRow(ctx, `select `+deviceSessionCols+` from device_sessions where id = $1`, id))
	if err != nil {
		return nil, wrap(err, "device session %q", id)
	}
	return ds, nil
}

func (s *Store) GetDeviceSessionByRefreshHash(ctx context.Context, hash string) (*domain.DeviceSession, error) {
	ds, err := scanDeviceSession(s.pool.QueryRow(ctx,
		`select `+deviceSessionCols+` from device_sessions where refresh_token_hash = $1`, hash))
	if err != nil {
		return nil, wrap(err, "device session by refresh hash")
	}
	return ds, nil
}

func (s *Store) UpdateDeviceSession(ctx context.Context, ds *domain.DeviceSession) error {
	tag, err := s.pool.Exec(ctx, `update device_sessions set device_name = $2, refresh_token_hash = $3,
		user_agent = $4, last_seen_at = $5, expires_at = $6, revoked_at = $7 where id = $1`,
		ds.ID, ds.DeviceName, ds.RefreshTokenHash, ds.UserAgent, ds.LastSeenAt, ds.ExpiresAt, ds.RevokedAt)
	return affected(tag, err, "update device session %q", ds.ID)
}

func (s *Store) RevokeDeviceChain(ctx context.Context, userID, deviceID string) error {
	_, err := s.pool.Exec(ctx, `update device_sessions set revoked_at = $3
		where user_id = $1 and device_id = $2 and revoked_at is null`,
		userID, deviceID, time.Now().UTC())
	return wrap(err, "revoke device chain %s/%s", userID, deviceID)
}

func (s *Store) RotateDeviceSession(ctx context.Context, oldID string, at time.Time, next *domain.DeviceSession) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx,
			`update device_sessions set revoked_at = $2 where id = $1 and revoked_at is null`, oldID, at)
		if err != nil {
			return wrap(err, "rotate device session %q", oldID)
		}
		if tag.RowsAffected() == 0 {
			return missingOrConflict(ctx, tx, `select exists (select 1 from device_sessions where id = $1)`, oldID,
				"rotate device session %q", oldID)
		}
		return insertDeviceSession(ctx, tx, next)
	})
}

// --- orgs ---------------------------------------------------------------------------

const orgCols = `id, name, slug, license_kind, created_at, updated_at`

func scanOrg(r scanner) (*domain.Organization, error) {
	var o domain.Organization
	err := r.Scan(&o.ID, &o.Name, &o.Slug, &o.LicenseKind, &o.CreatedAt, &o.UpdatedAt)
	return &o, err
}

func (s *Store) CreateOrg(ctx context.Context, o *domain.Organization) error {
	_, err := s.pool.Exec(ctx, `insert into organizations (`+orgCols+`) values ($1, $2, $3, $4, $5, $6)`,
		o.ID, o.Name, o.Slug, o.LicenseKind, o.CreatedAt, o.UpdatedAt)
	return wrap(err, "create org %q", o.ID)
}

func (s *Store) GetOrg(ctx context.Context, id string) (*domain.Organization, error) {
	o, err := scanOrg(s.pool.QueryRow(ctx, `select `+orgCols+` from organizations where id = $1`, id))
	if err != nil {
		return nil, wrap(err, "org %q", id)
	}
	return o, nil
}

func (s *Store) GetOrgBySlug(ctx context.Context, slug string) (*domain.Organization, error) {
	o, err := scanOrg(s.pool.QueryRow(ctx, `select `+orgCols+` from organizations where slug = $1`, slug))
	if err != nil {
		return nil, wrap(err, "org with slug %q", slug)
	}
	return o, nil
}

func (s *Store) PutOrgMembership(ctx context.Context, m *domain.OrgMembership) error {
	_, err := s.pool.Exec(ctx, `insert into org_memberships (org_id, user_id, role, created_at)
		values ($1, $2, $3, $4)
		on conflict (org_id, user_id) do update set role = excluded.role`,
		m.OrgID, m.UserID, m.Role, m.CreatedAt)
	return wrap(err, "put org membership %s/%s", m.OrgID, m.UserID)
}

func (s *Store) GetOrgMembership(ctx context.Context, orgID, userID string) (*domain.OrgMembership, error) {
	var m domain.OrgMembership
	err := s.pool.QueryRow(ctx, `select org_id, user_id, role, created_at from org_memberships
		where org_id = $1 and user_id = $2`, orgID, userID).Scan(&m.OrgID, &m.UserID, &m.Role, &m.CreatedAt)
	if err != nil {
		return nil, wrap(err, "org membership %s/%s", orgID, userID)
	}
	return &m, nil
}

func (s *Store) ListOrgMembers(ctx context.Context, orgID string) ([]store.OrgMember, error) {
	if _, err := s.GetOrg(ctx, orgID); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `select `+prefixed("u", userCols)+`, m.role
		from org_memberships m join users u on u.id = m.user_id
		where m.org_id = $1 order by u.id`, orgID)
	if err != nil {
		return nil, wrap(err, "list org members %q", orgID)
	}
	out, err := collect(rows, func(r scanner) (*store.OrgMember, error) {
		var m store.OrgMember
		u := &m.User
		err := r.Scan(&u.ID, &u.Email, &u.Name, &u.Initials, &u.Title, &u.AvatarURL, &u.CreatedAt, &u.UpdatedAt, &m.Role)
		return &m, err
	})
	return out, wrap(err, "list org members %q", orgID)
}

func (s *Store) ListOrgsForUser(ctx context.Context, userID string) ([]store.OrgWithRole, error) {
	rows, err := s.pool.Query(ctx, `select `+prefixed("o", orgCols)+`, m.role
		from org_memberships m join organizations o on o.id = m.org_id
		where m.user_id = $1 order by o.id`, userID)
	if err != nil {
		return nil, wrap(err, "list orgs for user %q", userID)
	}
	out, err := collect(rows, func(r scanner) (*store.OrgWithRole, error) {
		var o store.OrgWithRole
		err := r.Scan(&o.ID, &o.Name, &o.Slug, &o.LicenseKind, &o.CreatedAt, &o.UpdatedAt, &o.Role)
		return &o, err
	})
	return out, wrap(err, "list orgs for user %q", userID)
}

// --- invitations ----------------------------------------------------------------------

const invitationCols = `id, org_id, workspace_id, email, role, token_hash, invited_by, expires_at, accepted_at,
	accepted_by, revoked_at, declined_at, created_at`

func scanInvitation(r scanner) (*domain.Invitation, error) {
	var inv domain.Invitation
	var workspaceID *string
	err := r.Scan(&inv.ID, &inv.OrgID, &workspaceID, &inv.Email, &inv.Role, &inv.TokenHash, &inv.InvitedBy,
		&inv.ExpiresAt, &inv.AcceptedAt, &inv.AcceptedBy, &inv.RevokedAt, &inv.DeclinedAt, &inv.CreatedAt)
	inv.WorkspaceID = domain.Deref(workspaceID)
	return &inv, err
}

func (s *Store) CreateInvitation(ctx context.Context, inv *domain.Invitation) error {
	inv.Email = strings.ToLower(inv.Email)
	_, err := s.pool.Exec(ctx, `insert into invitations (`+invitationCols+`)
		values ($1, $2, nullif($3, ''), $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
		inv.ID, inv.OrgID, inv.WorkspaceID, inv.Email, inv.Role, inv.TokenHash, inv.InvitedBy,
		inv.ExpiresAt, inv.AcceptedAt, inv.AcceptedBy, inv.RevokedAt, inv.DeclinedAt, inv.CreatedAt)
	return wrap(err, "create invitation for %q", inv.Email)
}

func (s *Store) GetInvitation(ctx context.Context, id string) (*domain.Invitation, error) {
	inv, err := scanInvitation(s.pool.QueryRow(ctx, `select `+invitationCols+` from invitations where id = $1`, id))
	if err != nil {
		return nil, wrap(err, "invitation %q", id)
	}
	return inv, nil
}

func (s *Store) GetInvitationByTokenHash(ctx context.Context, hash string) (*domain.Invitation, error) {
	inv, err := scanInvitation(s.pool.QueryRow(ctx, `select `+invitationCols+` from invitations where token_hash = $1`, hash))
	if err != nil {
		return nil, wrap(err, "invitation by token")
	}
	return inv, nil
}

func (s *Store) GetPendingInvitation(ctx context.Context, workspaceID, email string) (*domain.Invitation, error) {
	inv, err := scanInvitation(s.pool.QueryRow(ctx, `select `+invitationCols+` from invitations
		where workspace_id = $1 and email = lower($2) and accepted_at is null and revoked_at is null
		and declined_at is null`, workspaceID, email))
	if err != nil {
		return nil, wrap(err, "pending invitation for %q", email)
	}
	return inv, nil
}

func (s *Store) ListPendingInvitations(ctx context.Context, workspaceID string) ([]domain.Invitation, error) {
	rows, err := s.pool.Query(ctx, `select `+invitationCols+` from invitations
		where workspace_id = $1 and accepted_at is null and revoked_at is null
		order by created_at desc, id desc`, workspaceID)
	if err != nil {
		return nil, wrap(err, "list invitations %q", workspaceID)
	}
	out, err := collect(rows, scanInvitation)
	if out == nil {
		out = []domain.Invitation{}
	}
	return out, wrap(err, "list invitations %q", workspaceID)
}

func (s *Store) UpdateInvitation(ctx context.Context, inv *domain.Invitation) error {
	inv.Email = strings.ToLower(inv.Email)
	tag, err := s.pool.Exec(ctx, `update invitations set email = $2, role = $3, token_hash = $4,
		expires_at = $5, accepted_at = $6, accepted_by = $7, revoked_at = $8, declined_at = $9 where id = $1`,
		inv.ID, inv.Email, inv.Role, inv.TokenHash, inv.ExpiresAt, inv.AcceptedAt, inv.AcceptedBy, inv.RevokedAt,
		inv.DeclinedAt)
	return affected(tag, err, "update invitation %q", inv.ID)
}

func (s *Store) ListInvitationsForEmail(ctx context.Context, email string, now time.Time) ([]domain.Invitation, error) {
	rows, err := s.pool.Query(ctx, `select `+invitationCols+` from invitations
		where email = lower($1) and accepted_at is null and revoked_at is null and declined_at is null
		and expires_at > $2 and workspace_id is not null
		order by created_at desc, id desc`, email, now)
	if err != nil {
		return nil, wrap(err, "list invitations for %q", email)
	}
	out, err := collect(rows, scanInvitation)
	if out == nil {
		out = []domain.Invitation{}
	}
	return out, wrap(err, "list invitations for %q", email)
}

func (s *Store) DeclineInvitation(ctx context.Context, id string, at time.Time) error {
	tag, err := s.pool.Exec(ctx, `update invitations set declined_at = $2
		where id = $1 and accepted_at is null and revoked_at is null and declined_at is null`, id, at)
	return affected(tag, err, "decline invitation %q", id)
}

// --- email sign-in codes ------------------------------------------------------------

const emailCodeCols = `id, email, code_hash, ip, attempts, expires_at, consumed_at, created_at`

func (s *Store) CreateEmailLoginCode(ctx context.Context, c *domain.EmailLoginCode) error {
	c.Email = strings.ToLower(c.Email)
	_, err := s.pool.Exec(ctx, `insert into email_login_codes (`+emailCodeCols+`)
		values ($1, $2, $3, $4, $5, $6, $7, $8)`,
		c.ID, c.Email, c.CodeHash, c.IP, c.Attempts, c.ExpiresAt, c.ConsumedAt, c.CreatedAt)
	return wrap(err, "create email login code %q", c.ID)
}

func (s *Store) CountEmailLoginCodes(ctx context.Context, email string, since time.Time) (int, error) {
	var n int
	err := s.pool.QueryRow(ctx, `select count(*) from email_login_codes
		where email = lower($1) and created_at >= $2`, email, since).Scan(&n)
	return n, wrap(err, "count email login codes for %q", email)
}

func (s *Store) CountEmailLoginCodesByIP(ctx context.Context, ip string, since time.Time) (int, error) {
	var n int
	err := s.pool.QueryRow(ctx, `select count(*) from email_login_codes
		where ip = $1 and created_at >= $2`, ip, since).Scan(&n)
	return n, wrap(err, "count email login codes for ip %q", ip)
}

func (s *Store) ConsumeEmailLoginCodes(ctx context.Context, email string, at time.Time) error {
	_, err := s.pool.Exec(ctx, `update email_login_codes set consumed_at = $2
		where email = lower($1) and consumed_at is null`, email, at)
	return wrap(err, "consume email login codes for %q", email)
}

func (s *Store) LatestEmailLoginCode(ctx context.Context, email string, now time.Time) (*domain.EmailLoginCode, error) {
	var c domain.EmailLoginCode
	err := s.pool.QueryRow(ctx, `select `+emailCodeCols+` from email_login_codes
		where email = lower($1) and consumed_at is null and expires_at > $2 and attempts < $3
		order by created_at desc, id desc limit 1`, email, now, domain.EmailCodeMaxAttempts).Scan(
		&c.ID, &c.Email, &c.CodeHash, &c.IP, &c.Attempts, &c.ExpiresAt, &c.ConsumedAt, &c.CreatedAt)
	if err != nil {
		return nil, wrap(err, "email login code for %q", email)
	}
	return &c, nil
}

func (s *Store) AddEmailLoginAttempt(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx, `update email_login_codes set attempts = attempts + 1
		where id = $1 and consumed_at is null and attempts < $2`, id, domain.EmailCodeMaxAttempts)
	return guarded(tag, err, "email login attempt %q", id)
}

func (s *Store) ConsumeEmailLoginCode(ctx context.Context, id string, at time.Time) error {
	tag, err := s.pool.Exec(ctx, `update email_login_codes set consumed_at = $2
		where id = $1 and consumed_at is null and attempts < $3`, id, at, domain.EmailCodeMaxAttempts)
	return guarded(tag, err, "consume email login code %q", id)
}

func (s *Store) DeleteEmailLoginCodesBefore(ctx context.Context, before time.Time) error {
	_, err := s.pool.Exec(ctx, `delete from email_login_codes where created_at < $1`, before)
	return wrap(err, "delete email login codes")
}

// guarded is affected for an update whose guard failing is a conflict, not a missing row.
func guarded(tag pgconn.CommandTag, err error, format string, args ...any) error {
	if err != nil {
		return wrap(err, format, args...)
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("%s: %w", fmt.Sprintf(format, args...), store.ErrConflict)
	}
	return nil
}

// --- agents ----------------------------------------------------------------------------

const agentCols = `id, org_id, name, initials, provider, model, label, system_prompt, created_by, created_at, updated_at`

func scanAgent(r scanner) (*domain.Agent, error) {
	var a domain.Agent
	err := r.Scan(&a.ID, &a.OrgID, &a.Name, &a.Initials, &a.Provider, &a.Model, &a.Label, &a.SystemPrompt,
		&a.CreatedBy, &a.CreatedAt, &a.UpdatedAt)
	return &a, err
}

func (s *Store) CreateAgent(ctx context.Context, a *domain.Agent) error {
	_, err := s.pool.Exec(ctx, `insert into agents (`+agentCols+`) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
		a.ID, a.OrgID, a.Name, a.Initials, a.Provider, a.Model, a.Label, a.SystemPrompt, a.CreatedBy, a.CreatedAt, a.UpdatedAt)
	return wrap(err, "create agent %q", a.ID)
}

func (s *Store) GetAgent(ctx context.Context, id string) (*domain.Agent, error) {
	a, err := scanAgent(s.pool.QueryRow(ctx, `select `+agentCols+` from agents where id = $1`, id))
	if err != nil {
		return nil, wrap(err, "agent %q", id)
	}
	return a, nil
}

func (s *Store) ListAgents(ctx context.Context, orgID string) ([]domain.Agent, error) {
	rows, err := s.pool.Query(ctx, `select `+agentCols+` from agents where org_id = $1 order by created_at, id`, orgID)
	if err != nil {
		return nil, wrap(err, "list agents %q", orgID)
	}
	out, err := collect(rows, scanAgent)
	return out, wrap(err, "list agents %q", orgID)
}

// --- integrations -------------------------------------------------------------------------

const integrationCols = `id, org_id, kind, name, detail, config, credentials_enc, created_at, updated_at`

func scanIntegration(r scanner) (*domain.Integration, error) {
	var i domain.Integration
	err := r.Scan(&i.ID, &i.OrgID, &i.Kind, &i.Name, &i.Detail, &i.Config, &i.CredentialsEnc, &i.CreatedAt, &i.UpdatedAt)
	return &i, err
}

func (s *Store) CreateIntegration(ctx context.Context, i *domain.Integration) error {
	cfg := i.Config
	if cfg == nil {
		cfg = map[string]any{}
	}
	_, err := s.pool.Exec(ctx, `insert into integrations (`+integrationCols+`) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
		i.ID, i.OrgID, i.Kind, i.Name, i.Detail, cfg, i.CredentialsEnc, i.CreatedAt, i.UpdatedAt)
	return wrap(err, "create integration %q", i.ID)
}

func (s *Store) ListIntegrations(ctx context.Context, orgID string) ([]domain.Integration, error) {
	rows, err := s.pool.Query(ctx, `select `+integrationCols+` from integrations where org_id = $1 order by created_at, id`, orgID)
	if err != nil {
		return nil, wrap(err, "list integrations %q", orgID)
	}
	out, err := collect(rows, scanIntegration)
	return out, wrap(err, "list integrations %q", orgID)
}

// --- workspaces ------------------------------------------------------------------------------

const workspaceCols = `id, org_id, name, repo_url, default_branch, created_at, updated_at`

func scanWorkspace(r scanner) (*domain.Workspace, error) {
	var w domain.Workspace
	err := r.Scan(&w.ID, &w.OrgID, &w.Name, &w.RepoURL, &w.DefaultBranch, &w.CreatedAt, &w.UpdatedAt)
	return &w, err
}

func (s *Store) CreateWorkspace(ctx context.Context, w *domain.Workspace) error {
	_, err := s.pool.Exec(ctx, `insert into workspaces (`+workspaceCols+`) values ($1, $2, $3, $4, $5, $6, $7)`,
		w.ID, w.OrgID, w.Name, w.RepoURL, w.DefaultBranch, w.CreatedAt, w.UpdatedAt)
	return wrap(err, "create workspace %q", w.ID)
}

func (s *Store) CreateProject(ctx context.Context, p store.NewProject) error {
	w := p.Workspace
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if o := p.Org; o != nil {
			if _, err := tx.Exec(ctx, `insert into organizations (`+orgCols+`) values ($1, $2, $3, $4, $5, $6)`,
				o.ID, o.Name, o.Slug, o.LicenseKind, o.CreatedAt, o.UpdatedAt); err != nil {
				return wrap(err, "create project: org %q", o.Slug)
			}
			if _, err := tx.Exec(ctx, `insert into org_memberships (org_id, user_id, role, created_at) values ($1, $2, 'owner', $3)`,
				o.ID, p.OwnerID, p.At); err != nil {
				return wrap(err, "create project: org owner")
			}
		}
		if _, err := tx.Exec(ctx, `insert into workspaces (`+workspaceCols+`) values ($1, $2, $3, $4, $5, $6, $7)`,
			w.ID, w.OrgID, w.Name, w.RepoURL, w.DefaultBranch, w.CreatedAt, w.UpdatedAt); err != nil {
			return wrap(err, "create project %q", w.ID)
		}
		if _, err := tx.Exec(ctx, `insert into workspace_memberships (workspace_id, user_id, role, created_at) values ($1, $2, 'owner', $3)`,
			w.ID, p.OwnerID, p.At); err != nil {
			return wrap(err, "create project: owner")
		}
		_, err := tx.Exec(ctx, `insert into threads (`+threadCols+`) values ($1, $2, 'project', null, 'General', 'team', $3, $4, $4)`,
			domain.GeneralThreadID(w.ID), w.ID, p.OwnerID, p.At)
		return wrap(err, "create project: general")
	})
}

func (s *Store) UpdateWorkspace(ctx context.Context, w *domain.Workspace) error {
	tag, err := s.pool.Exec(ctx, `update workspaces set name = $2, repo_url = $3, default_branch = $4, updated_at = $5
		where id = $1`, w.ID, w.Name, w.RepoURL, w.DefaultBranch, w.UpdatedAt)
	return affected(tag, err, "update workspace %q", w.ID)
}

func (s *Store) ListWorkspaceMembers(ctx context.Context, workspaceID string) ([]store.OrgMember, error) {
	if _, err := s.GetWorkspace(ctx, workspaceID); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `select `+prefixed("u", userCols)+`, m.role
		from workspace_memberships m join users u on u.id = m.user_id
		where m.workspace_id = $1 order by u.id`, workspaceID)
	if err != nil {
		return nil, wrap(err, "list workspace members %q", workspaceID)
	}
	out, err := collect(rows, func(r scanner) (*store.OrgMember, error) {
		var m store.OrgMember
		u := &m.User
		err := r.Scan(&u.ID, &u.Email, &u.Name, &u.Initials, &u.Title, &u.AvatarURL, &u.CreatedAt, &u.UpdatedAt, &m.Role)
		return &m, err
	})
	return out, wrap(err, "list workspace members %q", workspaceID)
}

func (s *Store) DeleteWorkspace(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx, `delete from workspaces where id = $1`, id)
	return affected(tag, err, "delete workspace %q", id)
}

func (s *Store) GetWorkspace(ctx context.Context, id string) (*domain.Workspace, error) {
	w, err := scanWorkspace(s.pool.QueryRow(ctx, `select `+workspaceCols+` from workspaces where id = $1`, id))
	if err != nil {
		return nil, wrap(err, "workspace %q", id)
	}
	return w, nil
}

func (s *Store) PutWorkspaceMembership(ctx context.Context, m *domain.WorkspaceMembership) error {
	_, err := s.pool.Exec(ctx, `insert into workspace_memberships (workspace_id, user_id, role, created_at)
		values ($1, $2, $3, $4)
		on conflict (workspace_id, user_id) do update set role = excluded.role`,
		m.WorkspaceID, m.UserID, m.Role, m.CreatedAt)
	return wrap(err, "put workspace membership %s/%s", m.WorkspaceID, m.UserID)
}

func (s *Store) GetWorkspaceMembership(ctx context.Context, workspaceID, userID string) (*domain.WorkspaceMembership, error) {
	var m domain.WorkspaceMembership
	err := s.pool.QueryRow(ctx, `select workspace_id, user_id, role, created_at from workspace_memberships
		where workspace_id = $1 and user_id = $2`, workspaceID, userID).Scan(&m.WorkspaceID, &m.UserID, &m.Role, &m.CreatedAt)
	if err != nil {
		return nil, wrap(err, "workspace membership %s/%s", workspaceID, userID)
	}
	return &m, nil
}

func (s *Store) ListWorkspacesForUser(ctx context.Context, userID string) ([]store.WorkspaceWithRole, error) {
	rows, err := s.pool.Query(ctx, `select `+prefixed("w", workspaceCols)+`, m.role
		from workspace_memberships m join workspaces w on w.id = m.workspace_id
		where m.user_id = $1 order by w.id`, userID)
	if err != nil {
		return nil, wrap(err, "list workspaces for user %q", userID)
	}
	out, err := collect(rows, func(r scanner) (*store.WorkspaceWithRole, error) {
		var w store.WorkspaceWithRole
		err := r.Scan(&w.ID, &w.OrgID, &w.Name, &w.RepoURL, &w.DefaultBranch, &w.CreatedAt, &w.UpdatedAt, &w.Role)
		return &w, err
	})
	return out, wrap(err, "list workspaces for user %q", userID)
}
