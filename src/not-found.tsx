import { useEffect } from 'react'
import { Link } from 'react-router-dom'

export function NotFound({ standalone = false }: { standalone?: boolean }) {
  useEffect(() => {
    const title = document.title
    document.title = 'Page not found · Dear Someday'
    return () => { document.title = title }
  }, [])

  const Section = standalone ? 'main' : 'section'
  return <Section className="not-found">
    <div className="not-found-art" aria-hidden="true">
      <span className="not-found-orbit" />
      <span className="not-found-day-details"><span /><span /><span /><span /></span>
      <span className="not-found-postcard" />
      <span className="not-found-stars" />
      <span className="not-found-moon" />
      <span className="not-found-envelope"><span className="not-found-flap" /><span className="not-found-seal">♥</span></span>
    </div>
    <p className="not-found-status">404 · Page not found</p>
    <h1>Maybe you’ll find it someday.</h1>
    <Link className="button primary" to="/">Back to Home</Link>
  </Section>
}
