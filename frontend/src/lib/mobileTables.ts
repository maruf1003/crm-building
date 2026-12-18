/**
 * На телефоне строки таблиц показываются карточками «подпись: значение» (см. index.css, .table-wrap).
 * Подписи берутся из заголовков столбцов: каждой ячейке ставится data-label = текст её <th>.
 * Следим за DOM, чтобы подписи появлялись и у строк, пришедших позже (пагинация, фильтры).
 * Таблица с классом keep-table остаётся обычной.
 */
const clean = (s: string | null | undefined) => (s ?? '').replace(/[↑↓▲▼]/g, '').replace(/\s+/g, ' ').trim()

function label(root: ParentNode) {
  root.querySelectorAll<HTMLTableElement>('.table-wrap table:not(.keep-table)').forEach((table) => {
    const heads: string[] = []
    const headRow = table.tHead?.rows[table.tHead.rows.length - 1]
    if (headRow) {
      for (const th of Array.from(headRow.cells)) {
        const text = clean(th.textContent)
        for (let k = 0; k < (th.colSpan || 1); k++) heads.push(text)
      }
    }
    for (const body of [...Array.from(table.tBodies), ...(table.tFoot ? [table.tFoot] : [])]) {
      for (const tr of Array.from(body.rows)) {
        let col = 0
        for (const td of Array.from(tr.cells)) {
          const l = (td.colSpan || 1) > 1 ? '' : heads[col] ?? ''
          if (td.getAttribute('data-label') !== l) td.setAttribute('data-label', l)
          col += td.colSpan || 1
        }
      }
    }
  })
}

export function startMobileTables() {
  let queued = false
  const run = () => {
    queued = false
    label(document)
  }
  const schedule = () => {
    if (!queued) {
      queued = true
      requestAnimationFrame(run)
    }
  }
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, characterData: true })
  schedule()
}
