import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Download, Printer } from 'lucide-react'
import { api, errorText } from '../api/client'
import type { ContractData } from '../api/types'
import { useI18n } from '../i18n'
import { Spinner, useToast } from '../components/ui'
import './contract.css'

/*
 * Печатная форма «Турар-жой қурилишига сармоя киритиш шартномаси» (по образцу sultandogovor.docx).
 * Текст договора — как в образце; подставляются только данные продажи.
 */

const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь']
const BLANK = '____________'

const num = (v: string | number) => {
  const n = Number(v)
  return Number.isInteger(n)
    ? n.toLocaleString('ru-RU').replace(/\s/g, ' ')
    : n.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\s/g, ' ')
}
const dmy = (iso: string) => iso.slice(0, 10).split('-').reverse().join('.')
const my = (iso: string) => `${iso.slice(5, 7)}.${iso.slice(0, 4)}`
const area = (v: string) => String(Number(v))

function phone(p: string) {
  const d = p.replace(/\D/g, '')
  const local = d.length === 12 && d.startsWith('998') ? d.slice(3) : d.length === 9 ? d : null
  return local ? `${local.slice(0, 2)} ${local.slice(2, 5)} ${local.slice(5, 7)} ${local.slice(7, 9)}` : p
}

function completion(iso: string | null) {
  if (!iso) return BLANK
  const [y, m, d] = iso.split('-').map(Number)
  return `${MONTHS[m - 1]} ${d}, ${y} -yil`
}

function objectText(c: ContractData) {
  const sameProject = c.apartments.every((a) => a.project === c.apartments[0].project)
  const place = (p: string) => `Бекобод шаҳар, Бобур МФЙ, «${p}» турар-жой мажмуаси`
  const apt = (a: ContractData['apartments'][number]) =>
    `${a.block}-блок, ${a.entrance}-подъезд, ${a.floor}-қават, ${a.number}-хонадон, ${a.rooms} хонали, умумий майдони ${area(a.area)} м²`
  const body = sameProject
    ? `${place(c.apartments[0].project)}, ${c.apartments.map(apt).join('; ')}`
    : c.apartments.map((a) => `${place(a.project)}, ${apt(a)}`).join('; ')
  return `${body}, нархи ${num(c.total)} АҚШ доллари`
}

function Signatures({ c }: { c: ContractData }) {
  return (
    <div className="ct-sign">
      <div className="ct-sign-col">
        <div className="ct-sign-head">Сотувчи :</div>
        <div>«SARAY BUILD» МЧЖ</div>
        <div>Директор: Yoldoshboyev N.D.</div>
        <div>&nbsp;</div>
        <div className="ct-sign-line">
          Имзо: <span className="ct-blank">{BLANK}</span>&nbsp;&nbsp;&nbsp;М.Ў.
          {c.sign && <img className="ct-sign-img" src={c.sign} alt="" />}
          {c.stamp && <img className="ct-stamp-img" src={c.stamp} alt="" />}
        </div>
      </div>
      <div className="ct-sign-col">
        <div className="ct-sign-head">Олувчи (Investor) :</div>
        <div>{c.client.full_name}</div>
        <div>Паспорт: {c.client.passport || BLANK}</div>
        <div>Манзил: {c.client.address || BLANK}</div>
        <div>Тел: {phone(c.client.phone)}</div>
        <div>&nbsp;</div>
        <div>Имзо: {BLANK}</div>
      </div>
    </div>
  )
}

const Ol = ({ children, start }: { children: ReactNode; start?: number }) => <ol start={start}>{children}</ol>

type Row = { label: string; due: string; amount: string }

/** До стольких строк график печатается одной колонкой; длиннее — двумя, чтобы с подписями занять один лист. */
const ONE_COLUMN_ROWS = 25

function ScheduleTable({ rows, from = 0 }: { rows: Row[]; from?: number }) {
  return (
    <table className="ct-table">
      <thead>
        <tr><th>№</th><th>Тўлов</th><th>Муддат (ой)</th><th className="num">Сумма, $</th></tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}><td>{from + i + 1}</td><td>{r.label}</td><td>{r.due}</td><td className="num">{num(r.amount)}</td></tr>
        ))}
      </tbody>
    </table>
  )
}

function Contract({ c, paperRef }: { c: ContractData; paperRef?: Ref<HTMLElement> }) {
  const obj = objectText(c)
  const installment = c.payment_type === 'installment'
  const down = Number(c.down_payment)
  const rows: Row[] = installment
    ? [
        ...(down > 0 ? [{ label: 'Бошланғич тўлов', due: my(c.contract_date), amount: c.down_payment }] : []),
        ...c.installments.map((i) => ({ label: `${i.number}-ой`, due: my(i.due_date), amount: i.amount })),
      ]
    : [{ label: 'Тўлиқ тўлов', due: my(c.contract_date), amount: c.total }]
  const half = Math.ceil(rows.length / 2)

  return (
    <article className="ct-paper" ref={paperRef}>
      <h1 className="ct-title">ТУРАР-ЖОЙ КУРИЛИШИГА САРМОЯ КИРИТИШ ШАРТНОМАСИ</h1>
      <div className="ct-bar">
        <span>Бекобод ш.</span>
        <span>№ {c.contract_number || '______'}&nbsp;&nbsp;&nbsp;&nbsp;{dmy(c.contract_date)} й.</span>
      </div>
      <p className="ct-intro">
        <b>‘’SARAY BUILD’’</b>&nbsp; Бундан буён матнда директор YOLDOSHBOYEV NURMUHAMMAD DILSHODJON O’GLI деб аталади бир
        томондан иккинчи томондан Ўзбекистон Республикаси фуқароси <b className="ct-fill">{c.client.full_name}</b> бундан буён матнда
        "Investor" деб аталади ва у ўз хоҳиш-иродаси ва ўз манфаатлари ёлида харакатланувчи шахс шартнома тузган,
        бундан буён матнда "шартнома" деб аталади.
      </p>

      <h2>Шартнома мавзуси</h2>
      <Ol>
        <li>Корхона коп каватли биноларини мустақил равишда ва (ёки) бошқа шахсларни (қурилиш пудратчилари ва бошқа ташкилотларни) жалб қилган ҳолда, Тошкент вилояти Бекабод шахар Бобур MФЙ 364 уй да жойлашган турар-жой биноларини жойлаштириш билан қуришни ўз зиммасига олади.</li>
        <li>Иш жадвали ва молиялаштириш жадвали билан белгиланган объектни етказиб бериш муддати олдин белгиланади {completion(c.completion_date)} агар ушбу мажбуриятнинг бажарилишига тўсқинлик қиладиган ва фирмманинг назорати остида бўлмаган ҳолатлар юзага келса, шу жумладан Давлат қабул комиссиясининг далолатномаси имзоланган санага қараб, кўчмас мулк объектини етказиб бериш муддати ўзгартирилиши мумкин.</li>
        <li>Ушбу шартнома бўйича инвестиция объекти қурилиш объектининг бир қисми бўлган, лойиҳага мувофиқ қуйидаги хусусиятларга ега бўлган турар-жой биноси ҳисобланади: <b className="ct-fill">{obj} сотдим.</b></li>
      </Ol>

      <h2>Томонларнинг ҳуқуқ ва мажбуриятлари</h2>
      <p className="ct-sub">"Investor"нинг ҳуқуқ ва мажбуриятлари:</p>
      <Ol>
        <li>"Investor" қурилишга ўзининг инвестиция ҳиссасини кисман ва ушбу шартномада белгиланган муддатларда қўшиши шарт.</li>
        <li>"Investor" қурилишга нақд пул шаклида сармоя киритиши шарт.</li>
        <li>"Investor" объектни қабул қилиш ва топшириш далолатномаси бўйича объектни қурилиши тугаганлиги ва ушбу шартномага мувофиқ топширишга тайёрлиги тўғрисида хабарнома "фирма" дан олинган кундан бошлаб 10 (ўн) кун ичида қабул қилиши шарт. Агар" Investor" қабул қилиш муддатини сабабсиз бузса, фирманинг объектни "Investor"га ўтказиш мажбурияти бажарилган ҳисобланади ва белгиланган муддатдан кейин тасодифий ўлим ва/ёки объектга зарар етказиш хавфи"Investor" га ўтади.</li>
        <li>"Investor" ўз мулкий ҳуқуқларини белгиланган тартибда рўйхатга олиш органида рўйхатдан ўтказиши ва объектга унинг номига егалик ҳуқуқини рўйхатдан ўтказиш билан боғлиқ барча харажатларни ўз зиммасига олиши шарт.</li>
        <li>"Investor" биноларни, биноларни ва унга туташ ҳудудларни ишлатиш учун техник (юк кўтарувчи деворларни реконструксия қилмаслик ёки бузмаслик), ёнғин ва санитария қоидалари ва қоидаларига риоя қилиши, бинонинг жабҳасини, майдонини ва жамоат мулкини ўзгартирмаслиги ва бино билан мувофиқлаштириши шарт. Ускуналарни ўрнатишда"фирма" – кондиционерлар, турли хил антенналар, панжара.</li>
        <li>"Investor" инвестиция объектини сақлаш харажатларини қоплаш учун зарур бўлган харажатларни ўз вақтида тўлаши шарт.</li>
        <li>"Investor" уларнинг шахсий иштирокини талаб қиладиган барча тадбирларда иштирок етиши керак.</li>
        <li>"Investor "банк реквизитларидаги ўзгаришлар (паспорт маълумотлари, манзил, жорий ҳисоб рақами, telefon рақамлари ва бошқалар) тўғрисида" фирма " ни ёзма равишда хабардор қилиши шарт.) ва ўзгаришлар содир бўлганидан кейин 7 (етти) кун ичида янги маълумотларни тақдим етинг.</li>
        <li>Ўтказилган биноларнинг сифати тўғрисида аниқланган камчиликлар рўйхати билан шарҳлар топилган тақдирда Investor 20 (йигирма) кун ичида фирмани ёзма равишда хабардор қилиши шарт. Фирма аниқланган камчиликларни бартараф етгандан сўнг, квартирани ушбу шартномада белгиланган тартибда қабул қилинг.</li>
        <li>Ушбу шартнома бўйича ҳуқуқ ва мажбуриятлар ўтказилиши мумкин (бегоналаштирилган, тайинланган ва ҳоказо.) кўрсатилган тўлиқ ҳисса кейин учинчи шахсга қайта расмийлаштириш давлат рўйхатидан ўтказилиши керак, бу "Investor" томонидан мустақил равишда ва унинг ҳисобидан амалга оширилади.</li>
        <li>"Investor" ушбу шартноманинг бажарилиши тўғрисида "фирма" дан маълумот олиш ҳуқуқига ега.</li>
        <li>Агар фирма ушбу шартнома шартларини бузса, "Investor" шартномани бир томонлама бекор қилиш ва шартнома бўйича у томонидан инвестиция депозит ҳисобварағига киритилган маблағларни олиш ҳуқуқига ега.</li>
      </Ol>

      <h2>Фирманинг ҳуқуқ ва мажбуриятлари:</h2>
      <Ol>
        <li>"Фирма "ушбу шартнома мавзусига мувофиқ" инвесторнинг " инвестиция ҳиссасидан мақсадли фойдаланишни таъминлаши шарт.</li>
        <li>Фирма турар-жой иншоотини қуриш ва ишга туширишни лойиҳа-смета ҳужжатлари, шаҳарсозлик нормалари ва қоидаларига мувофиқ амалга ошириши шарт.</li>
        <li>"Фирма "тасдиқланган кундан бошлаб қурилиш объектини қабул қилиш тўғрисидаги Давлат қабул комиссиясининг далолатномаси"," ер тузиш "Давлат унитар корхонасида давлат рўйхатидан ўтказилганлиги тўғрисида "Investor" га хабарнома юбориши шарт Тошкент вилояти Бекабод шахар кўчмас мулкини рўйхатга олиш ва кадастр хизмати", "Investor" га объектни қабул қилиш ва топширишга тайёрлиги тўғрисида хабарнома юбориши шарт.</li>
        <li>"Фирма" объектни қабул қилиш акти бўйича "Investor" га топшириши шарт. Бу шартнома, "Investor" тўлиқ инвестиция ҳисса, шунингдек, унинг номи билан мулк ҳуқуқларини рўйхатдан ўтказиш учун барча зарур ҳужжатлар билан "Investor" таъминлаш учун ўз мажбуриятларини бажаради шарти.</li>
        <li>Фирма Investor билан келишилган ҳолда, агар бу шаҳарсозлик нормалари ва қоидаларининг қўшимча талабларини бажариш билан объектив боғлиқ бўлса, объектни қуришни якунлаш вақтини ўзгартиришга ҳақли.</li>
      </Ol>

      <h2>Томонларнинг жавобгарлиги ва низоларни ҳал қилиш тартиби</h2>
      <Ol>
        <li>Investor томонидан ушбу шартнома бўйича инвестиция ҳиссасини киритиш шартларини уч ой ичида уч мартадан ортиқ мунтазам равишда бузганлиги ёки инвестиция ҳиссасини бир ойдан ортиқ кечиктирганлиги учун фирма ушбу шартномани суддан ташқари бир томонлама равишда инвесторга ёзма хабар бериш орқали бекор қилишга ҳақлидир. 10 (ўн) кутилаётган тугатиш санасидан олдинги календар кун. шартнома бекор қилинган сана. Бундай ҳолда," фирма " объектни инвестиция қилиш учун бошқа инвесторни жалб қилиш ҳуқуқига ега ва "Investor"томонидан инвестиция ҳиссаси сифатида киритилган маблағлар"фирма" мулкида қолади.</li>
        <li>Акс ҳолда, шартнома бўйича ўз мажбуриятларини бажармаганлик ёки лозим даражада бажармаганлик учун томонларнинг жавобгарлиги Узбекистон Республикасининг фуқаролик кодекси ва Узбекистон Республикаси қонун ҳужжатларининг бошқа норматив ҳужжатлари билан белгиланади.</li>
      </Ol>

      <h2>Форс-Major Ҳолатлари-Асосий</h2>
      <Ol>
        <li>Томонлар ушбу шартнома бўйича мажбуриятларни тўлиқ ёки қисман бажармаганлик учун жавобгарликдан озод қилинади, агар мажбуриятларнинг белгиланган бажарилмаслиги форс-major ҳолатлари (форс-major ҳолатлари) натижаси бўлса.</li>
        <li>Форс-major ҳолатлари деганда епидемия, пандемия, тошқин, ёнғин, зилзила ва бошқа табиий офатлар, урушлар ва ҳарбий ҳаракатлар, давлат ва жамоат еҳтиёжлари учун ер участкасини олиб қўйиш, ер участкасини ажратиш тўғрисидаги қарорни бекор қилиш каби ҳолатлар тушунилади. давлат органлари томонидан ушбу шартнома бўйича мажбуриятларни бажаришни имконсиз қиладиган давлат шартлари билан ер участкасидан фойдаланиш билан боғлиқ ҳужжатлар ва муқаррар ва томонларнинг хоҳиш-иродаси назорати остида бўлмаган бошқа ҳолатлар қабул қилиниши сифатида.</li>
      </Ol>

      <h2>Шартномани ўзгартириш ва бекор қилиш</h2>
      <Ol>
        <li>Шартноманинг томонларнинг ўзаро ёзма розилиги билан алмаштирилган қоидага маъноси ва мақсади бўйича енг яқин бўлган қоида билан алмаштирилади.</li>
        <li>
          Томонлар томонидан шартномани муддатидан олдин бекор қилиш қуйидаги ҳолларда мумкин::
          <Ol>
            <li>томонларнинг ўзаро келишувига биноан;</li>
            <li>"жамият"ташаббуси билан;</li>
            <li>"Investor" ташаббуси билан;</li>
            <li>форс-major ҳолатлари туфайли.</li>
          </Ol>
        </li>
        <li>Ушбу шартномага ҳар қандай ўзгартириш ёки қўшимчалар, шу жумладан мажбуриятдаги шахсларнинг ҳар қандай ўзгариши (даъво ҳуқуқини бериш, қарзни ўтказиш ва бошқалар.), иккала томон томонидан келишиб олинади ва ушбу шартномага қўшимча шартнома имзолаш орқали ёзма равишда расмийлаштирилади.</li>
        <li>Томонлар шартнома бўйича ўз ҳуқуқ ва мажбуриятларини бошқа томоннинг ёзма розилигисиз учинчи шахсларга ўтказа олмайди.</li>
        <li>Ушбу шартномага қўшимчалар унинг ажралмас қисмини ташкил қилади.</li>
        <li>Агар банк реквизитлари ўзгартирилса, томонлар юз берган ўзгаришлар тўғрисида 7 (етти) кун ичида бир-бирларини ёзма равишда хабардор қилишлари ва янги банк тафсилотларини тақдим етишлари шарт.</li>
      </Ol>

      <Signatures c={c} />

      <section className="ct-annex">
        <h2>Шартномага 1-илова. Тўлов жадвали</h2>
        <p className="ct-line">Investor: <b>{c.client.full_name}</b></p>
        <p className="ct-line">Объект: <b>{obj}</b></p>
        <p className="ct-line">
          Шартнома суммаси: <b>{num(c.total)} АҚШ доллари</b>.{' '}
          {installment ? (
            <>
              {down > 0 && <>Бошланғич тўлов: <b>{num(c.down_payment)}</b>. </>}
              Қолган сумма {c.months} ой давомида ҳар ойда тўланади.
            </>
          ) : (
            <>Тўлов бир йўла тўлиқ амалга оширилади.</>
          )}
        </p>
        {rows.length <= ONE_COLUMN_ROWS ? (
          <ScheduleTable rows={rows} />
        ) : (
          <div className={`ct-two${half > 22 ? ' dense' : ''}`}>
            <ScheduleTable rows={rows.slice(0, half)} />
            <ScheduleTable rows={rows.slice(half)} from={half} />
          </div>
        )}
        <Signatures c={c} />
      </section>
    </article>
  )
}

export default function ContractPrint() {
  const { id } = useParams()
  const { t } = useI18n()
  const q = useQuery({
    queryKey: [`/sales/${id}/`, 'contract'],
    queryFn: async () => (await api.get<ContractData>(`/sales/${id}/contract/`)).data,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
  })
  const c = q.data
  const toast = useToast()
  const paper = useRef<HTMLElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)

  // На узком экране лист A4 уменьшается под ширину (zoom), при печати и в PDF — исходный размер
  useLayoutEffect(() => {
    const box = scroll.current
    if (!box) return
    const fit = () => {
      const a4 = (210 * 96) / 25.4
      const z = Math.min(1, (box.clientWidth - 12) / a4)
      box.style.setProperty('--ct-zoom', String(Math.max(0.3, z)))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(box)
    return () => ro.disconnect()
  }, [c])

  const download = async () => {
    if (!paper.current || busy) return
    setBusy(true)
    try {
      const { downloadContractPdf } = await import('../lib/contractPdf')
      await downloadContractPdf(paper.current, document.title)
    } catch (e) {
      toast(errorText(e), true)
    } finally {
      setBusy(false)
    }
  }

  // Имя файла при «Сохранить как PDF» берётся из заголовка страницы
  useEffect(() => {
    if (!c) return
    const prev = document.title
    const a = c.apartments[0]
    document.title = a ? `Shartnoma_${a.block}-blok_${a.number}-kv` : `Shartnoma_${c.contract_number}`
    return () => { document.title = prev }
  }, [c])

  if (q.isLoading) return <Spinner />
  if (!c) return <div className="ct-screen"><div className="error-box">{q.error ? String(q.error) : '—'}</div></div>

  return (
    <div className="ct-screen">
      <div className="ct-toolbar no-print">
        <Link to={`/sales/${c.id}`} className="btn ghost sm"><ArrowLeft size={16} /> {t.backToSale}</Link>
        <span className="strong ct-toolbar-title">{t.contractDoc} №{c.contract_number}</span>
        <div className="ct-toolbar-actions">
          <button className="btn ct-tb-btn" onClick={download} disabled={busy} title={t.contractDownload}>
            {busy ? <span className="ct-spin" /> : <Download size={16} />} <span className="ct-btn-label">{busy ? t.contractPreparing : t.contractDownload}</span>
          </button>
          <button className="btn primary" onClick={() => window.print()} title={t.contractPrint}>
            <Printer size={16} /> <span className="ct-btn-label">{t.contractPrint}</span>
          </button>
        </div>
      </div>
      {c.status === 'cancelled' && <div className="error-box no-print ct-note">{t.contractCancelled}</div>}
      {(!c.sign || !c.stamp) && <div className="hint-box no-print ct-note">{t.contractNoAssets}</div>}
      <div className="ct-scroll" ref={scroll}>
        <Contract c={c} paperRef={paper} />
      </div>
    </div>
  )
}
