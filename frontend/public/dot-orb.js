/**
 * Шарик загрузки из точек (в стиле «thinking orb»): точечная сфера на наклонной оси
 * вращается, по ней пробегает коралловый меридиан-сканер. Чистый canvas 2D, без зависимостей.
 *
 * Файл лежит в public/ и подключается обычным <script> в index.html, чтобы шарик крутился
 * сразу, ещё до загрузки основного бандла. React берёт ту же функцию через src/lib/dotOrb.ts.
 *
 * window.mountDotOrb(canvas, { size, color?, accent?, speed? }) -> stop()
 */
;(function () {
  var GOLDEN = Math.PI * (3 - Math.sqrt(5))
  var TILT = 0.38 // наклон оси, рад
  var SPIN = 0.55 // вращение сферы, рад/с
  var SCAN = 1.9 // скорость меридиана, рад/с
  var SCAN_W = 0.42 // ширина меридиана, рад
  var TAU = Math.PI * 2

  function mountDotOrb(cv, opts) {
    var size = opts.size
    var color = opts.color || '27,42,65'
    var accent = opts.accent || '228,87,46'
    var speed = opts.speed || 1
    var ctx = cv.getContext('2d')
    if (!ctx) return function () {}
    var dpr = Math.min(2, window.devicePixelRatio || 1)
    cv.width = cv.height = Math.round(size * dpr)
    cv.style.width = cv.style.height = size + 'px'
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    // Точки равномерно по сфере (спираль Фибоначчи); на маленьком размере их меньше
    var n = size >= 48 ? 240 : size >= 30 ? 150 : 70
    var pts = []
    for (var i = 0; i < n; i++) {
      var y = 1 - (2 * (i + 0.5)) / n
      var r = Math.sqrt(1 - y * y)
      pts.push([Math.cos(i * GOLDEN) * r, y, Math.sin(i * GOLDEN) * r])
    }
    var c = size / 2
    var R = size * 0.4
    var dot = Math.max(0.7, (size / 64) * 1.45)
    var ct = Math.cos(TILT)
    var st = Math.sin(TILT)

    function draw(t) {
      ctx.clearRect(0, 0, size, size)
      var rot = t * SPIN * speed
      var scan = (t * SCAN * speed) % TAU
      var br = R * (1 + 0.035 * Math.sin(t * 1.7 * speed))
      var cr = Math.cos(rot)
      var sr = Math.sin(rot)
      for (var j = 0; j < n; j++) {
        var p = pts[j]
        // вращение вокруг оси Y
        var x1 = p[0] * cr - p[2] * sr
        var z1 = p[0] * sr + p[2] * cr
        // расстояние до меридиана-сканера (в системе экрана)
        var d = Math.abs(Math.atan2(z1, x1) - scan)
        if (d > Math.PI) d = TAU - d
        var glow = Math.max(0, 1 - d / SCAN_W)
        // наклон оси к зрителю
        var y2 = p[1] * ct - z1 * st
        var z2 = p[1] * st + z1 * ct
        var k = (z2 + 1) / 2 // 0 — дальняя сторона, 1 — ближняя
        var a = Math.min(1, 0.1 + 0.72 * k + glow * 0.25 * k)
        ctx.fillStyle = 'rgba(' + (glow > 0.15 ? accent : color) + ',' + a + ')'
        ctx.beginPath()
        ctx.arc(c + x1 * br, c + y2 * br, dot * (0.5 + 0.6 * k + glow * 0.35), 0, TAU)
        ctx.fill()
      }
    }

    // Общие часы: все шарики на странице крутятся синхронно
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      draw(1.2)
      return function () {}
    }
    var raf = 0
    function loop() {
      if (!cv.isConnected) return // экран загрузки заменён React — останавливаемся
      if (!document.hidden) draw(performance.now() / 1000)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return function () {
      cancelAnimationFrame(raf)
    }
  }

  window.mountDotOrb = mountDotOrb
  var boot = document.getElementById('boot-orb')
  if (boot) mountDotOrb(boot, { size: 72 })
})()
