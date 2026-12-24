import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, RotateCcw } from 'lucide-react'
import { api, errorText } from '../api/client'
import type { Apartment, Block, Client, PayMethod, Project, SaleDetail, ScheduleRow } from '../api/types'
import { useI18n } from '../i18n'
import { useAll, useOne } from '../lib/hooks'
import { money, today } from '../lib/format'
import { buildSchedule, onDay, sumRows } from '../lib/schedule'
import { Field, SearchInput, useToast } from '../components/ui'
import ScheduleEditor from '../components/ScheduleEditor'
import PaymentDaySelect from '../components/PaymentDaySelect'
import { ClientFields, emptyClient, type ClientDraft } from './Clients'

export default function SaleNew() {
  const { t } = useI18n()
  const nav = useNavigate()
  const toast = useToast()
  const qc = useQueryClient()
  const [sp] = useSearchParams()

  // --- квартира
  const preApt = useOne<Apartment>(sp.get('apartment') ? `/apartments/${sp.get('apartment')}/` : null)
  const [projectId, setProjectId] = useState('')
  const [blockId, setBlockId] = useState('')
  const [aptId, setAptId] = useState(sp.get('apartment') ?? '')
  const projects = useAll<Project>('/projects/')
  const blocks = useAll<Block>('/blocks/', { project: projectId }, !!projectId)
  const freeApts = useAll<Apartment>('/apartments/', { block: blockId, status: 'free,reserved', ordering: 'number' }, !!blockId)
  useEffect(() => {
    if (preApt.data) {
      setProjectId(String(preApt.data.project))
      setBlockId(String(preApt.data.block))
    }
  }, [preApt.data])
  const apartment = freeApts.data?.find((a) => String(a.id) === aptId) ?? (preApt.data && String(preApt.data.id) === aptId ? preApt.data : undefined)
  // ещё квартиры в этот же договор (один клиент покупает несколько)
  const [extraIds, setExtraIds] = useState<string[]>([])
  const extras = (freeApts.data ?? []).filter((a) => extraIds.includes(String(a.id)) && String(a.id) !== aptId)
  const allApts = apartment ? [apartment, ...extras] : []
  const totalArea = Math.round(allApts.reduce((sum, a) => sum + Number(a.area), 0) * 100) / 100
  const [ppm, setPpm] = useState<string | number>('')

  // --- клиент
  const [clientMode, setClientMode] = useState<'existing' | 'new'>(sp.get('client') ? 'existing' : 'new')
  const [clientSearch, setClientSearch] = useState('')
  const [clientId, setClientId] = useState(sp.get('client') ?? '')
  const [newClient, setNewClient] = useState<ClientDraft>(emptyClient)
  const clients = useAll<Client>('/clients/', { search: clientSearch }, clientMode === 'existing')
  const preClient = useOne<Client>(sp.get('client') ? `/clients/${sp.get('client')}/` : null)
  const clientOptions = useMemo(() => {
    const list = clients.data ?? []
    return preClient.data && !list.some((c) => c.id === preClient.data!.id) ? [preClient.data, ...list] : list
  }, [clients.data, preClient.data])

  // --- условия
  const nextNum = useQuery({ queryKey: ['next-number'], queryFn: async () => (await api.get('/sales/next-number/')).data.contract_number as string })
  const [terms, setTerms] = useState({
    contract_number: '',
    contract_date: today(),
    price: '' as string | number,
    discount: 0 as string | number,
    payment_type: 'installment' as 'installment' | 'full',
    down_payment: '' as string | number,
    months: 12,
    // день оплаты — отдельная договорённость с клиентом, из даты договора не берётся
    payment_day: null as number | null,
    first_due_date: '',
    down_payment_method: 'cash' as PayMethod,
    record_down_payment: true,
    notes: '',
  })
  useEffect(() => {
    if (nextNum.data) setTerms((v) => (v.contract_number ? v : { ...v, contract_number: nextNum.data! }))
  }, [nextNum.data])
  // цена за м² подставляется из квартиры, но вводится вручную; цена = общая площадь × цена за м²
  useEffect(() => {
    if (apartment) setPpm((v) => (v === '' ? apartment.price_per_m2 : v))
  }, [apartment])
  useEffect(() => {
    if (!apartment) return
    const p = Number(ppm)
    const price = p > 0 ? Math.round(totalArea * p * 100) / 100 : allApts.reduce((sum, a) => sum + Number(a.price), 0)
    setTerms((v) => ({ ...v, price }))
    setCustomRows(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apartment?.id, ppm, totalArea])
  const total = Number(terms.price || 0) - Number(terms.discount || 0)
  const remainder = Math.max(0, total - Number(terms.down_payment || 0))
  const autoRows = useMemo(() => buildSchedule(remainder, Number(terms.months), terms.first_due_date, terms.payment_day), [remainder, terms.months, terms.first_due_date, terms.payment_day])
  const monthly = buildSchedule(remainder, Number(terms.months), terms.contract_date)[0]?.amount ?? 0
  const [customRows, setCustomRows] = useState<ScheduleRow[] | null>(null)
  const rows = customRows ?? autoRows
  const scheduleOk = terms.payment_type === 'full' || Math.abs(sumRows(rows) - remainder) < 0.005

  const [files, setFiles] = useState<File[]>([])

  const create = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        ...terms,
        apartment: Number(aptId),
        extra_apartments: extras.map((a) => a.id),
        price_per_m2: Number(ppm) > 0 ? ppm : null,
        price: terms.price || undefined,
        discount: terms.discount || 0,
        down_payment: terms.down_payment || 0,
      }
      if (clientMode === 'existing') body.client = Number(clientId)
      else body.new_client = newClient
      if (terms.payment_type === 'full') {
        body.months = 0
        delete body.first_due_date
        delete body.payment_day
      } else if (customRows) {
        body.schedule = customRows.map((r) => ({ due_date: r.due_date, amount: r.amount }))
      }
      const { data } = await api.post<SaleDetail>('/sales/', body)
      for (const file of files) {
        const fd = new FormData()
        fd.append('sale', String(data.id))
        fd.append('doc_type', /\.pdf$/i.test(file.name) ? 'contract' : 'other')
        fd.append('file', file)
        await api.post('/documents/', fd).catch((e) => toast(errorText(e), true))
      }
      return data
    },
    onSuccess: (sale) => {
      qc.invalidateQueries()
      toast(t.saved)
      nav(`/sales/${sale.id}/contract`, { replace: true })
    },
    onError: (e) => toast(errorText(e), true),
  })

  const canSubmit =
    !!aptId &&
    (clientMode === 'existing' ? !!clientId : !!newClient.full_name && !!newClient.phone) &&
    !!terms.contract_number &&
    total > 0 &&
    (terms.payment_type === 'full' || (remainder > 0 && Number(terms.months) > 0 && !!terms.payment_day && !!terms.first_due_date && scheduleOk))

  const setT = (patch: Partial<typeof terms>) => {
    setTerms((v) => ({ ...v, ...patch }))
    if ('down_payment' in patch || 'months' in patch || 'first_due_date' in patch || 'payment_day' in patch || 'price' in patch || 'discount' in patch) setCustomRows(null)
  }

  /** Первый платёж по умолчанию: день оплаты в месяце, следующем за датой договора. */
  const defaultFirst = (contractDate: string, day: number | null) => (contractDate && day ? onDay(contractDate, day, 1) : '')
  const setContractDate = (contract_date: string) => {
    // дату первого платежа, исправленную вручную, не трогаем
    const auto = terms.first_due_date === defaultFirst(terms.contract_date, terms.payment_day)
    setT(auto ? { contract_date, first_due_date: defaultFirst(contract_date, terms.payment_day) } : { contract_date })
  }

  return (
    <div className="stack">
      <div className="page-head"><h1>{t.newSale}</h1></div>

      <div className="card">
        <div className="card-head"><h2>1. {t.apartment}</h2></div>
        <div className="form-grid">
          <Field label={t.project}>
            <select value={projectId} onChange={(e) => { setProjectId(e.target.value); setBlockId(''); setAptId(''); setExtraIds([]) }}>
              <option value="">—</option>
              {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label={t.block}>
            <select value={blockId} onChange={(e) => { setBlockId(e.target.value); setAptId(''); setExtraIds([]) }} disabled={!projectId}>
              <option value="">—</option>
              {blocks.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
          <Field label={t.chooseApartment} full>
            <select value={aptId} onChange={(e) => setAptId(e.target.value)} disabled={!blockId}>
              <option value="">—</option>
              {freeApts.data?.map((a) => (
                <option key={a.id} value={a.id}>
                  №{a.number} · {t.entrance} {a.entrance} · {t.floor} {a.floor} · {t.roomsN(a.rooms)} · {a.area} m² · {money(a.price)}{a.status === 'reserved' ? ` · ${t.as_reserved}: ${a.reserved_for}` : ''}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {apartment && (
          <p className="muted">
            {apartment.project_name} · {t.block} {apartment.block_name} · №{apartment.number} · {t.roomsN(apartment.rooms)} · {apartment.area} m²
          </p>
        )}
        {apartment && (freeApts.data?.length ?? 0) > 1 && (
          <div>
            <div className="strong">{t.addApartments}</div>
            <div className="small muted" style={{ marginBottom: 8 }}>{t.addApartmentsHint}</div>
            <div className="chips">
              {freeApts.data!.filter((a) => String(a.id) !== aptId).map((a) => {
                const on = extraIds.includes(String(a.id))
                return (
                  <button key={a.id} type="button" className={`chip${on ? ' on' : ''}`} aria-pressed={on}
                    title={`${t.entrance} ${a.entrance} · ${t.floor} ${a.floor} · ${t.roomsN(a.rooms)} · ${a.area} m²`}
                    onClick={() => setExtraIds((v) => (on ? v.filter((x) => x !== String(a.id)) : [...v, String(a.id)]))}>
                    №{a.number} <span className="small">{a.area} m²</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}
        {apartment && (
          <div className="row" style={{ gap: 18, marginTop: 12, flexWrap: 'wrap' }}>
            <span>{t.totalArea}: <b>{totalArea} m²</b>{extras.length > 0 && <span className="muted"> · {t.apartmentsN(allApts.length)}</span>}</span>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>2. {t.client}</h2>
          <div className="seg">
            <button className={clientMode === 'new' ? 'on' : ''} onClick={() => setClientMode('new')}>{t.newClient}</button>
            <button className={clientMode === 'existing' ? 'on' : ''} onClick={() => setClientMode('existing')}>{t.existingClient}</button>
          </div>
        </div>
        {clientMode === 'new' ? (
          <ClientFields v={newClient} onChange={setNewClient} />
        ) : (
          <div className="filters">
            <Field label={t.search}><SearchInput value={clientSearch} onChange={setClientSearch} /></Field>
            <Field label={t.chooseClient}>
              <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
                <option value="">—</option>
                {clientOptions.map((c) => <option key={c.id} value={c.id}>{c.full_name} · {c.phone}</option>)}
              </select>
            </Field>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head"><h2>3. {t.contract}</h2></div>
        <div className="form-grid">
          <Field label={t.contractNumber}><input value={terms.contract_number} onChange={(e) => setT({ contract_number: e.target.value })} /></Field>
          <Field label={t.contractDate}><input type="date" value={terms.contract_date} onChange={(e) => setContractDate(e.target.value)} /></Field>
          <Field label={t.pricePerM2} hint={totalArea ? `× ${totalArea} m²` : undefined}><input type="number" step="0.01" min={0} value={ppm} onChange={(e) => setPpm(e.target.value)} /></Field>
          <Field label={t.price}><input type="number" step="0.01" value={terms.price} onChange={(e) => setT({ price: e.target.value })} /></Field>
          <Field label={t.discount}><input type="number" step="0.01" min={0} value={terms.discount} onChange={(e) => setT({ discount: e.target.value })} /></Field>
          <Field label={t.paymentType}>
            <select value={terms.payment_type} onChange={(e) => setT({ payment_type: e.target.value as 'full' | 'installment' })}>
              <option value="installment">{t.pt_installment}</option>
              <option value="full">{t.pt_full}</option>
            </select>
          </Field>
          {terms.payment_type === 'installment' && (
            <>
              <Field label={t.downPayment} hint={total ? `${Math.round((Number(terms.down_payment || 0) / total) * 100)}%` : undefined}>
                <input type="number" step="0.01" min={0} value={terms.down_payment} onChange={(e) => setT({ down_payment: e.target.value })} />
              </Field>
              <Field label={t.months}><input type="number" min={1} max={240} value={terms.months} onChange={(e) => setT({ months: Number(e.target.value) })} /></Field>
              <Field label={`${t.paymentDay} *`} hint={(terms.payment_day ?? 0) > 28 ? t.paymentDayShort : t.paymentDayHint}>
                <PaymentDaySelect value={terms.payment_day} onChange={(d) => setT({ payment_day: d, first_due_date: defaultFirst(terms.contract_date, d) })} />
              </Field>
              <Field label={t.firstDueDate}><input type="date" value={terms.first_due_date} onChange={(e) => setT({ first_due_date: e.target.value })} /></Field>
            </>
          )}
          <Field label={t.method}>
            <select value={terms.down_payment_method} onChange={(e) => setT({ down_payment_method: e.target.value as PayMethod })}>
              <option value="cash">{t.pm_cash}</option><option value="card">{t.pm_card}</option><option value="transfer">{t.pm_transfer}</option>
            </select>
          </Field>
          <label className="check"><input type="checkbox" checked={terms.record_down_payment} onChange={(e) => setT({ record_down_payment: e.target.checked })} /> {t.recordDown}</label>
          <Field label={`${t.documents} (${t.docFormats})`} full>
            <input type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.webp,.zip,.rar,.txt" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
          </Field>
          <Field label={t.notes} full><textarea value={terms.notes} onChange={(e) => setT({ notes: e.target.value })} /></Field>
        </div>
        <div className="grid grid-4" style={{ marginTop: 18 }}>
          <div className="kpi dark card"><div className="label">{t.totalToPay}</div><div className="value">{money(total)}</div></div>
          {terms.payment_type === 'installment' && (
            <>
              <div className="kpi card"><div className="label">{t.downPayment}</div><div className="value">{money(terms.down_payment || 0)}</div></div>
              <div className="kpi card"><div className="label">{t.remainder}</div><div className="value">{money(remainder)}</div></div>
              <div className="kpi card"><div className="label">{t.monthly}</div><div className="value accent">{money(monthly)}</div><div className="sub">× {terms.months}</div></div>
            </>
          )}
        </div>
      </div>

      {terms.payment_type === 'installment' && rows.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h2>4. {t.schedulePreview}</h2>
            {customRows ? (
              <button className="btn sm" onClick={() => setCustomRows(null)}><RotateCcw size={14} /> {t.regenerate}</button>
            ) : (
              <button className="btn sm" onClick={() => setCustomRows(autoRows.map((r) => ({ ...r })))}><Pencil size={14} /> {t.editSchedule}</button>
            )}
          </div>
          {customRows ? (
            <ScheduleEditor rows={customRows} onChange={setCustomRows} target={remainder} />
          ) : (
            <div className="table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
              <table>
                <thead><tr><th>{t.month}</th><th>{t.dueDate}</th><th className="num">{t.amount}</th></tr></thead>
                <tbody>
                  {autoRows.map((r) => (
                    <tr key={r.number}><td className="muted">{r.number}</td><td>{r.due_date.split('-').reverse().join('.')}</td><td className="num">{money(r.amount)}</td></tr>
                  ))}
                </tbody>
                <tfoot><tr><td colSpan={2}>{t.total}</td><td className="num">{money(sumRows(autoRows))}</td></tr></tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn" onClick={() => nav(-1)}>{t.cancel}</button>
        <button className="btn primary" disabled={!canSubmit || create.isPending} onClick={() => create.mutate()}>{t.createSale}</button>
      </div>
    </div>
  )
}
