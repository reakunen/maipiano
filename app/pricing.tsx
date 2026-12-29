'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Check, FileMusic, CalendarDays, ArrowRight } from 'lucide-react'
import {
  monthlyCents,
  transcriptionCents,
  monthlyPrice,
  monthlyLimit,
  transcriptionPrice,
  type Membership,
} from '@/lib/transcription-price'
import { useShop } from './shop-context'
import { Skeleton } from './skeletons'
import styles from './pricing.module.css'

export function useMembership() {
  const { store, ready } = useShop()
  const owner = store.plans ? store.user?.id : undefined
  const [status, setStatus] = useState<{ owner: string; info?: Membership }>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!owner) return
    const controller = new AbortController()
    const signal = controller.signal
    fetch('/api/membership', { headers: { 'x-piano-user': owner }, cache: 'no-store', signal })
      .then(async (res) => {
        if (!res.ok) throw new Error()
        const info = await res.json()
        if (!signal.aborted) setStatus({ owner, info })
      })
      .catch(() => {
        if (!signal.aborted) setStatus({ owner })
      })
    return () => controller.abort()
  }, [owner, attempt])
  return {
    info: owner && owner === status?.owner ? status.info : undefined,
    loading: !ready || (!!owner && owner !== status?.owner),
    unavailable:
      owner && owner === status?.owner && !status.info ? (
        <p role="alert">
          Couldn’t check your plan.{' '}
          <button
            className="inline-link"
            onClick={() => {
              setStatus(undefined)
              retry(attempt + 1)
            }}
          >
            Try again
          </button>
        </p>
      ) : null,
  }
}

const monthlySavings = ((transcriptionCents * monthlyLimit - monthlyCents) / 100).toFixed(2)

export function Pricing() {
  const { store, openAccount } = useShop()
  const { info, loading, unavailable } = useMembership()
  const highlightSingle = !loading && (!store.plans || !!unavailable)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [returning, setReturning] = useState(false)
  useEffect(() => setReturning(new URLSearchParams(location.search).has('subscribed')), [])
  async function checkout() {
    if (!store.user) return openAccount()
    if (!info || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/membership?action=' + (info.subscribed ? 'manage' : 'subscribe'), {
        method: 'POST',
        headers: { 'x-piano-user': store.user.id },
      })
      const data = await res.json()
      if (!res.ok || !data.url) throw new Error()
      location.assign(data.url)
    } catch {
      setError('Couldn’t open Stripe. Please try again.')
      setBusy(false)
    }
  }
  return (
    <section className={styles.pricing}>
      <h1>Transcription plans</h1>
      <p>Turn recordings of up to five minutes into piano sheet music.</p>
      <div className={styles.grid}>
        <article data-featured={highlightSingle}>
          <h2>
            <FileMusic /> Single score
          </h2>
          <p>
            <strong>{transcriptionPrice}</strong> per recording
          </p>
          <ul>
            <li>
              <Check /> One piano score at your playing level
            </li>
            <li>
              <Check /> One payment, no subscription
            </li>
          </ul>
          <Link href="/transcribe" className={highlightSingle ? 'btn primary full' : 'btn secondary full'}>
            Transcribe a recording <ArrowRight size={17} />
          </Link>
        </article>
        <article data-featured={!loading && !highlightSingle}>
          <h2>
            <CalendarDays /> Monthly
          </h2>
          <p>
            <strong>{monthlyPrice}</strong> per month
          </p>
          <ul>
            <li>
              <Check /> {monthlyLimit} recordings per billing month
            </li>
            <li>
              <Check /> Save ${monthlySavings} when you use all {monthlyLimit}
            </li>
          </ul>
          {loading ? (
            <Skeleton height={46} />
          ) : (
            unavailable ||
            (!store.plans ? (
              <p>Monthly signup is currently unavailable.</p>
            ) : (
              <>
                {info?.active && (
                  <div className={styles.usage} role="status">
                    <b>
                      {info.remaining} of {monthlyLimit} recordings left
                    </b>
                    <span>
                      {info.canceling ? 'Plan ends' : 'Renews'}{' '}
                      {new Date(info.resets!).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </span>
                  </div>
                )}
                {returning && !info?.active && (
                  <p role="status">
                    Waiting for payment confirmation.{' '}
                    <button className="inline-link" onClick={() => location.reload()}>
                      Refresh status
                    </button>
                  </p>
                )}
                {info?.subscribed && !info.active && !returning && (
                  <p>Check your billing details to resume your plan.</p>
                )}
                {info?.active && (
                  <Link className="btn primary full" href="/transcribe">
                    {info.remaining ? 'Use my plan' : 'Transcribe a single score'} <ArrowRight size={17} />
                  </Link>
                )}
                <button
                  className={info?.active ? 'inline-link' : 'btn primary full'}
                  onClick={checkout}
                  disabled={busy || (returning && !info?.subscribed)}
                >
                  {busy
                    ? 'Opening Stripe…'
                    : info?.subscribed
                      ? 'Manage subscription'
                      : !store.user
                        ? 'Sign in to subscribe'
                        : 'Subscribe for ' + monthlyPrice + ' / month'}
                </button>
              </>
            ))
          )}
          {error && <p role="alert">{error}</p>}
        </article>
      </div>
      <h2>{store.plans ? 'Included with both options' : 'Included with your score'}</h2>
      <p>
        Get a printable PDF, editable MusicXML and a piano MP3. GPT review is optional and subject to
        availability. If it’s unavailable, your browser transcription is saved.
      </p>
      {store.plans && (
        <p>
          Monthly plans renew automatically. Unused recordings expire at renewal. Extra scores cost{' '}
          {transcriptionPrice} each and require a separate purchase. Cancel through Manage subscription. Your
          saved scores stay in My Library.
        </p>
      )}
    </section>
  )
}
