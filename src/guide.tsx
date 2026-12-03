import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { appearances, states } from './api'

type Entry = { term: string; description: ReactNode; to?: string }
type Topic = { id: string; title: string; entries: Entry[] }

const topics: Topic[] = [
  {
    id: 'capsule-states',
    title: 'Capsule states',
    entries: [
      { term: states.draft, description: 'Write and attach files. Edits save as you go, and a draft appears in your list once it has content.' },
      { term: states.grace, description: 'After you choose Seal away, you can edit for up to 24 hours or until the opening time arrives. Use Seal now to lock it immediately. Withdraw returns it to Drafts. It seals again at the original deadline, or becomes ready if the opening time arrives first.' },
      { term: states.sealed, description: 'The letter and attachments are locked. Use Organize, where available, to update its collection, tags, or favorite status.' },
      { term: states.ready, description: 'The scheduled time has arrived. Choose Break the seal whenever you want to read the capsule.' },
      { term: states.opened, description: 'Read the original, download attachments, or add a reply alongside the letter.' },
    ],
  },
  {
    id: 'opening-schedules',
    title: 'Opening schedules',
    entries: [
      { term: 'On a date', description: 'Choose a date and time zone. The time defaults to 00:00 at the start of that date.' },
      { term: 'After a while', description: 'Choose a span such as 100 days or one year. The opening date is calculated when you seal the capsule.' },
      { term: 'Special date', description: <>Reuse a birthday, anniversary, or other date saved under <Link to="/settings#special-dates">Special dates</Link>.</> },
      { term: 'Surprise me', description: 'Choose a date range. A date is drawn when you seal the capsule and revealed when it is ready to open.' },
      { term: 'Seal immediately', description: 'Lock the capsule as soon as you seal it. The scheduled opening time still applies.' },
    ],
  },
  {
    id: 'visibility',
    title: 'Visibility',
    entries: [
      { term: 'Normal', description: 'Shows the title, collection, and any public opening date. Sealed cards with a public date show a countdown.' },
      { term: 'Quiet', description: 'Shows the usual capsule details and hides the countdown and cover progress.' },
      { term: 'Mystery', description: 'Shows the public opening date or range. The title, collection, attachment details, and links stay hidden until the capsule is ready.' },
      { term: 'Forgotten', description: <>Keeps the capsule out of the archive and statistics until it is ready. Find it earlier under <Link to="/settings#hidden-capsules">Hidden capsules</Link>.</> },
    ],
  },
  {
    id: 'capsule-options',
    title: 'Capsule options',
    entries: [
      { term: 'Appearance', description: <>Choose {Object.values(appearances).join(', ')}. The cover style and the three finishes below are decorative.</> },
      { term: 'Wax seal', description: 'Gives the capsule card a round rose seal and adds a rose accent to the sealed view.' },
      { term: 'Stamp', description: 'Adds a dashed border around the capsule card icon, like the edge of a postage stamp.' },
      { term: 'Stationery', description: 'Adds a double border along the sides of the letter when you open it.' },
      { term: 'Favorite', description: <>Stars the capsule so you can find it again using <Link to="/archive?favorites=true">Favorites only in Archive</Link>.</> },
      { term: 'Email reminder', description: <>Requests an email to your account address when the capsule is ready to open. Turn on <strong>Email reminders</strong> and manage title previews in <Link to="/settings#preferences">Settings → Preferences</Link>.</> },
    ],
  },
  {
    id: 'writing-and-replies',
    title: 'Writing and replies',
    entries: [
      { term: 'At the time of writing', description: 'Add a snapshot of your day, such as a place, a song, or a feeling. The snapshot is sealed with the letter.' },
      { term: 'Reply to yesterday', description: 'Add a reply to an opened capsule. It stays alongside the original letter.' },
      { term: 'Write to tomorrow', description: 'Start a linked capsule with its own future opening date.' },
      { term: 'Reference', description: 'Type # or use Insert reference to link to a capsule or a reply.' },
      { term: 'Quote', description: 'Copy a passage from an opened letter or reply and keep its source attached to the quote.' },
      { term: 'Embed', description: 'Insert a card that shows the details currently visible for the linked capsule.' },
      { term: 'Echoes', description: 'See visible capsules and replies that link back to the one you are reading.' },
    ],
  },
  {
    id: 'pages',
    title: 'Pages',
    entries: [
      { term: 'Home', to: '/', description: 'Find capsules ready to open and up to six upcoming capsules with visible opening dates. Use Scheduled openings to see counts for a date range.' },
      { term: 'Archive', to: '/archive', description: 'Search, sort, and filter visible capsules. Switch between cards and a list.' },
      { term: 'Timeline', to: '/timeline', description: 'Browse by the date capsules were sealed or are scheduled to open.' },
      { term: 'Collections', to: '/collections', description: 'Browse the built-in collections or create your own to group capsules.' },
      { term: 'Correspondence', to: '/correspondence', description: 'Find replies and linked capsules. Use Threads to group capsules that belong to an ongoing conversation.' },
      { term: 'Constellations', to: '/constellations', description: 'Explore a map of visible links between capsules. Switch to a list to browse the same connections.' },
      { term: 'Drafts', to: '/drafts', description: 'Continue a saved draft.' },
      { term: 'Recently Deleted', to: '/deleted', description: 'Restore deleted items within 30 days or delete them permanently.' },
      { term: 'Settings', to: '/settings', description: 'Set your display name and avatar. Manage your account, time zone, reminders, special dates, and exports. System follows your device theme. Light and Dark set it directly.' },
      { term: 'Account statistics', to: '/account', description: 'From your email in the sidebar, see totals for visible capsules and open the matching archive filters.' },
    ],
  },
]

export function Guide() {
  const { hash } = useLocation()

  useEffect(() => {
    if (!hash) {
      window.scrollTo({ top: 0 })
      return
    }
    const heading = document.getElementById(hash.slice(1))
    heading?.focus({ preventScroll: true })
    heading?.scrollIntoView()
  }, [hash])

  return <article className="guide">
    <div className="page-heading"><h1>Guide</h1></div>
    <nav className="guide-topics" aria-label="Guide topics">
      {topics.map(({ id, title }) => <Link key={id} to={`#${id}`}>{title}</Link>)}
    </nav>
    {topics.map(({ id, title, entries }) => <section key={id} aria-labelledby={id}>
      <h2 id={id} tabIndex={-1}>{title}</h2>
      <dl className="guide-entries">
        {entries.map(({ term, description, to }) => <div key={term}>
          <dt>{to ? <Link to={to}>{term}</Link> : term}</dt>
          <dd>{description}</dd>
        </div>)}
      </dl>
    </section>)}
  </article>
}
