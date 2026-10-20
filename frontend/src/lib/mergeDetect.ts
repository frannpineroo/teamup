export type MergeCandidate = { id: string; headSha: string; base: string }

/** Ids of the pull requests whose head is already in origin/<base>. A check that fails
 * counts as not merged: detection runs again on the next fetch. */
export async function mergedPrs(prs: MergeCandidate[], isMerged: (headSha: string, base: string) => Promise<boolean>): Promise<string[]> {
  const out: string[] = []
  for (const pr of prs) {
    if (await isMerged(pr.headSha, pr.base).catch(() => false)) out.push(pr.id)
  }
  return out
}
