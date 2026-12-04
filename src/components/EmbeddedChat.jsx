/**
 * EmbeddedChat — thin wrapper that renders Chat in embedded mode.
 *
 * FloatingTeamChat lazy-imports this file so the Chat module is not in the
 * initial bundle. Passing embedded={true} prevents Chat from mutating the host
 * page's .page-content DOM styles.
 */
import Chat from '../pages/Chat'

export default function EmbeddedChat() {
  return <Chat embedded />
}
