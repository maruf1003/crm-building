/** Выбор дня оплаты: число месяца от 1 до 31. */
export default function PaymentDaySelect({ value, onChange }: { value: number | null; onChange: (day: number | null) => void }) {
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">—</option>
      {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
    </select>
  )
}
