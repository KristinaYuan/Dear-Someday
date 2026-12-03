import { useEffect, useId, useRef, useState } from 'react'
import { CalendarDays } from 'lucide-react'

function displayDate(iso: string) {
  return iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : ''
}

function formatInput(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return displayDate(value)
  const parts = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (parts) return `${parts[1].padStart(2, '0')}/${parts[2].padStart(2, '0')}/${parts[3]}`
  const digits = value.replace(/\D/g, '').slice(0, 8)
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join('/')
}

function parseDate(text: string) {
  if (text.length !== 10) return ''
  const [month, day, year] = text.split('/')
  if (year === '0000') return ''
  const iso = `${year}-${month}-${day}`
  const parsed = new Date(`${iso}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : ''
}

export function DateInput({ label, value = '', onChange, required }: {
  label: string; value?: string; onChange: (value: string) => void; required?: boolean
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [edit, setEdit] = useState<{ iso: string; text: string }>()
  const [touched, setTouched] = useState(false)
  const text = edit?.iso === value ? edit.text : displayDate(value)
  const invalid = Boolean(text && !parseDate(text))
  const error = 'Enter a valid date in MM/DD/YYYY.'
  useEffect(() => { input.current?.setCustomValidity(invalid ? error : '') }, [invalid, text])

  function update(text: string) {
    const iso = parseDate(text)
    setEdit({ iso, text })
    if (iso !== value) onChange(iso)
  }

  return <div className="date-input">
    <label htmlFor={id}>{label}</label>
    <div className="date-input-control">
      <input id={id} ref={input} inputMode="numeric" placeholder="MM/DD/YYYY" required={required}
        value={text} onChange={(event) => update(formatInput(event.currentTarget.value))} onBlur={() => setTouched(true)}
        aria-invalid={touched && invalid ? true : undefined} aria-describedby={touched && invalid ? `${id}-error` : undefined} />
      <span className="date-calendar">
        <CalendarDays size={17} aria-hidden="true" />
        <input type="date" aria-label={`Choose ${label.toLowerCase()} from calendar`} value={value}
          onClick={(event) => {
            try { event.currentTarget.showPicker?.() } catch { /* Use the browser's native input interaction. */ }
          }}
          onChange={(event) => update(displayDate(event.currentTarget.value))} />
      </span>
    </div>
    {touched && invalid && <small id={`${id}-error`} className="date-error" role="status">{error}</small>}
  </div>
}
