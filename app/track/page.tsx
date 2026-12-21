/**
 * /track — enter a reference ID. A plain GET form, so it works without JavaScript.
 */
import { redirect } from 'next/navigation'
import { BrandMark } from '../components/ChatApp'
import { REFERENCE_ID_PATTERN } from '@/src/domain/types'

export const dynamic = 'force-dynamic'

export default async function TrackIndex({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const ref = (await searchParams).ref?.trim().toUpperCase()
  if (ref && REFERENCE_ID_PATTERN.test(ref)) redirect(`/track/${ref}`)

  return (
    <main className="shell">
      <div className="app">
        <header className="header">
          <BrandMark />
          <div className="header-text">
            <div className="header-title">TransPay · Track a transfer</div>
            <div className="header-sub">Enter the reference ID from your receipt</div>
          </div>
        </header>
        <form className="track-form" method="get" action="/track">
          <input type="text" name="ref" placeholder="TP-PHP-20261221-0001" defaultValue={ref ?? ''} aria-label="Reference ID" />
          <button className="btn" type="submit">
            Track
          </button>
        </form>
        {ref ? <div className="error" style={{ margin: '0 16px' }}>That is not a valid reference ID.</div> : null}
      </div>
    </main>
  )
}
