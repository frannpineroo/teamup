import { useSession } from '../store/session'

/** Home: what opens after sign-in. */
export function Home() {
  const { session, openProject } = useSession()
  return (
    <div className="home">
      <ul aria-label="Recent">
        {session.workspaces.map((w) => (
          <li key={w.id}>
            <button type="button" onClick={() => openProject(w.id)}>
              {w.name}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
