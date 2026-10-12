package dbschema

import "testing"

func TestApplyPrisma(t *testing.T) {
	s := New()
	s.ApplyPrisma("prisma/schema.prisma", `
datasource db { provider = "postgresql" url = env("DATABASE_URL") }
generator client { provider = "prisma-client-js" }

enum Role { USER ADMIN }

// a user
model User {
  id      Int      @id @default(autoincrement())
  email   String   @unique
  name    String?
  role    Role     @default(USER)
  tags    String[]
  posts   Post[]
  @@map("users")
}

model Post {
  id       Int     @id
  title    String
  authorId Int?
  author   User?   @relation(fields: [authorId], references: [id], onDelete: Cascade)
}

model Like {
  userId Int
  postId Int
  user   User @relation(fields: [userId], references: [id])
  post   Post @relation(fields: [postId], references: [id])
  @@id([userId, postId])
}
`)
	want := "Like(userId Int pk, postId Int pk) userId>User(id) postId>Post(id); " +
		"Post(id Int pk, title String, authorId Int?) authorId>User(id); " +
		"User(id Int pk, email String, name String?, role Role, tags String[])"
	if got := describe(s); got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
	if len(s.Warnings) != 0 {
		t.Fatalf("warnings = %+v", s.Warnings)
	}
}

func TestApplyPrismaUnclosedModel(t *testing.T) {
	s := New()
	s.ApplyPrisma("schema.prisma", "model A {\n  id Int @id\n")
	if len(s.Warnings) != 1 || s.Warnings[0].Line != 1 || s.Warnings[0].Message != "model A is not closed" {
		t.Fatalf("warnings = %+v", s.Warnings)
	}
}

func TestApplyPrismaReplacesModel(t *testing.T) {
	s := New()
	s.ApplyPrisma("a/schema.prisma", "model A {\n  id Int @id\n}\n")
	s.ApplyPrisma("b/schema.prisma", "model A {\n  key String @id\n}\n")
	if got := describe(s); got != "A(key String pk)" {
		t.Fatalf("got %s", got)
	}
}
