/**
 * PDF договора для кнопки «Скачать»: снимок листа (html2canvas) режется на страницы A4
 * по границам абзацев, пунктов, строк таблицы и блока подписей — строки не разрываются,
 * приложение с графиком начинается с новой страницы. Поля — как в оригинале docx.
 */
import { jsPDF } from 'jspdf'
import html2canvas from 'html2canvas-pro'

const PAGE = { w: 210, h: 297, top: 20, bottom: 20, left: 30, right: 15 } // мм
const PX_PER_MM = 96 / 25.4

/** Места, где можно закончить страницу (низ блока, CSS px от верха листа). */
function breakPoints(paper: HTMLElement) {
  const top = paper.getBoundingClientRect().top
  const y = (el: Element) => el.getBoundingClientRect().bottom - top
  const points = new Set<number>()
  paper.querySelectorAll('.ct-bar, p, li, tr').forEach((el) => points.add(y(el)))
  paper.querySelectorAll('.ct-sign').forEach((el) => {
    // печать выступает ниже блока подписей — страница не должна её разрезать
    const imgs = [...el.querySelectorAll('img')].map(y)
    points.add(Math.max(y(el), ...imgs))
  })
  const annex = paper.querySelector('.ct-annex')
  return {
    points: [...points].sort((a, b) => a - b),
    forced: annex ? annex.getBoundingClientRect().top - top : null,
  }
}

function paginate(total: number, pageH: number, points: number[], forced: number | null) {
  const pages: [number, number][] = []
  let start = 0
  while (start < total - 1 && pages.length < 60) {
    const limit = start + pageH
    let end: number
    if (forced !== null && forced > start + 1 && forced <= limit) end = forced // приложение — с новой страницы
    else if (limit >= total) end = total // остаток помещается целиком
    else {
      const fit = points.filter((p) => p > start + 1 && p <= limit)
      end = fit.length ? fit[fit.length - 1] : limit
    }
    pages.push([start, end])
    start = end
  }
  return pages
}

export async function downloadContractPdf(paper: HTMLElement, filename: string) {
  document.documentElement.classList.add('ct-capturing')
  try {
    await document.fonts.ready
    const { points, forced } = breakPoints(paper)
    const total = paper.scrollHeight
    const contentW = PAGE.w - PAGE.left - PAGE.right
    const contentH = PAGE.h - PAGE.top - PAGE.bottom
    const pageHpx = contentH * PX_PER_MM
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
    // Каждая страница рисуется отдельным холстом: один холст на весь договор на телефонах
    // (особенно iPhone) превышает лимит размера, и часть листа — печать, подпись, цвета — пропадает.
    // В копии листа для снимка оставляем «окно» высотой в страницу и сдвигаем содержимое вверх.
    const pages = paginate(total, pageHpx, points, forced)
    for (const [i, [a, b]] of pages.entries()) {
      const h = Math.ceil(b - a)
      const canvas = await html2canvas(paper, {
        scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false,
        onclone: (doc) => {
          const p = doc.querySelector<HTMLElement>('.ct-paper')
          if (!p) return
          const inner = doc.createElement('div')
          inner.style.marginTop = `${-a}px`
          while (p.firstChild) inner.appendChild(p.firstChild)
          p.appendChild(inner)
          p.style.height = `${h}px`
          p.style.overflow = 'hidden'
        },
      })
      if (i > 0) pdf.addPage()
      const mmH = (b - a) / PX_PER_MM
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', PAGE.left, PAGE.top, contentW, mmH, undefined, 'FAST')
      canvas.width = canvas.height = 0 // освободить память до следующей страницы
    }
    pdf.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`)
  } finally {
    document.documentElement.classList.remove('ct-capturing')
  }
}
