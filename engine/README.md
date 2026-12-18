# Koenji 3D · 0.2.0

Встраиваемый модуль для браузера на Three.js r187. Код камеры и постобработки разделён с проектом [Kōenji Station](https://github.com/norio/tokyo-platform). В состав движка не входят станция, аватары, трекинг, текстуры станции и сюжетный переход между эпохами. Демо «Атриум» рисуется из геометрии и процедурных материалов без загрузки внешних файлов.

## Один тег в HTML

Скопируй `dist/koenji.js` на свой сайт и укажи путь к модели. Это автономный ES-модуль с Three.js внутри. Пример работает на обычной HTML-странице без сборщика. Страница должна открываться по HTTP или HTTPS. Для WebGPU используй HTTPS или localhost.

```html
<koenji-viewer src="/models/watch.glb" preset="studio" orbit
               style="height: min(72vh, 640px)">
  Загружаем часы…
</koenji-viewer>
<script type="module">
  import { defineViewer } from '/koenji.js'
  defineViewer()
</script>
```

- `orbit` включает вращение и масштабирование мышью и касаниями. Без него элемент не перехватывает прокрутку.
- `transparent` оставляет видимым фон сайта и включает облегчённый режим.
- `environment="/lighting/room.hdr"` загружает собственную панораму RGBE. Поддерживаются файлы HDR, без EXR.
- `quality` принимает `auto`, `cinema`, `balanced` или `lite`. Варианты `preset` — `studio`, `sunset`, `daylight` и `blueHour`.
- Событие `koenji-ready` передаёт `detail.app` и `detail.model`. Событие `koenji-error` содержит ошибку в `detail`. Смена атрибутов пересоздаёт экземпляр. Для плавной работы с загруженной сценой используй `element.engine`.
- Собственный текст внутри элемента служит запасным содержимым. Чтобы показать свой текст ошибки, замени его в обработчике `koenji-error`.

## Установка в существующий проект

Пакет устанавливается из локального архива. Публикация в npm для этого не нужна. Исполняй команды из каталога проекта, куда скопирован tgz.

```sh
npm install ./romandevpy-koenji3d-0.2.0.tgz three@0.187.0
npm install -D @types/three@0.187.0
```

Вторая команда нужна проектам на TypeScript. Основной импорт использует установленный в проекте Three.js. Не смешивай его с автономным модулем в одной сцене. Шейдеры проверены с r187, поэтому версия закреплена.

```js
import { createEngine } from '@romandevpy/koenji3d'

const host = document.querySelector('#product') // контейнеру нужна высота в CSS
const app = await createEngine(host, {
  preset: 'sunset', orbit: true,
  look: { exposure: 1.08, bloom: 0.12, grain: 0.008 }
})
const model = await app.loadModel('/models/watch.glb')
const off = app.onFrame(dt => { model.root.rotation.y += dt * 0.15 })
app.canvas.addEventListener('click', event => {
  const hit = app.pick(event.clientX, event.clientY, model.root)
  if (hit) console.log(hit.object.name)
})

// Вызови при закрытии виджета или уходе со страницы.
async function closeProduct() {
  off()
  await app.dispose()
}
```

В React создавай сцену после монтирования внутри эффекта, во Vue используй onMounted. Вызывай dispose при размонтировании, в том числе когда инициализация завершилась уже после закрытия компонента. Пример для React с обработкой двойного запуска эффекта в Strict Mode.

```jsx
import { useEffect, useRef } from 'react'
import { createEngine } from '@romandevpy/koenji3d'

export function Product({ src }) {
  const host = useRef(null)
  useEffect(() => {
    let closed = false, app
    createEngine(host.current, { preset: 'studio', orbit: true })
      .then(async instance => {
        if (closed) return instance.dispose()
        app = instance
        await app.loadModel(src)
      })
      .catch(error => {
        if (!closed) {
          void app?.dispose()
          console.error(error)
        }
      })
    return () => { closed = true; void app?.dispose() }
  }, [src])
  return <div ref={host} style={{ height: 480 }} />
}
```

## Собственная сцена

Движок создаёт отдельные canvas, WebGPURenderer, Scene и PerspectiveCamera в переданном контейнере. Для объектов из своего кода доступен обычный Three.js. Единица длины в эффектах соответствует метру.

```js
import { createEngine, THREE as T, disposeObject } from './dist/koenji.js'

const app = await createEngine(document.querySelector('main'), {
  position: [2, 1.8, 6], target: [0, 1, 0], orbit: true
})
const ring = new T.Mesh(
  new T.TorusGeometry(1, 0.12, 24, 128),
  new T.MeshStandardMaterial({ color: 0xc49956, metalness: 0.85, roughness: 0.26 })
)
ring.position.y = 1.5
ring.castShadow = ring.receiveShadow = true
app.scene.add(ring)
app.addWater({ width: 18, depth: 18, ripple: 0.003 })
app.onFrame((dt, t) => { ring.rotation.y = t * 0.4 })

async function close() {
  disposeObject(ring)
  await app.dispose()
}
```

## Студия, свет и отражения

Открой автономную студию в современном браузере. Для эталонной платформы нужен WebGPU. Камера поворачивается перетаскиванием, кнопки со стрелками перемещают её по платформе. Кнопка камеры переключает четыре позиции. Попробуй «После дождя» и открой «Графика». В режиме станции положение солнца связано с небом, запечённым светом и тенями. Профиль «Сумерки» меняет свет и тон кадра, геометрия и время суток в запечённой панораме сохраняются.

В меню «Графика» выбери «Студия GLB», затем «Открыть GLB». Можно сразу перейти по адресу студии с `?model=1`. При отсутствии WebGPU запускается облегчённый просмотрщик моделей на WebGL 2. Выбор локального файла не отправляет модель на сервер. Упакуй буферы и текстуры в GLB. На время импорта модели убедись, что в меню настроен нужный профиль. Переключение между станцией и режимом GLB перезагружает страницу, поэтому сохрани изменения в JSON заранее.

### Применить настройки из студии в проекте

В нижней части панели сохрани JSON и положи его в статические ресурсы проекта. Каждый режим интерфейса принимает при загрузке свой тип JSON. Функция SDK принимает оба типа. Для станции она переводит относительные множители света в настройки стандартного закатного освещения. Файл содержит параметры, геометрия, карта окружения и запечённый свет в него не входят.

```js
import { createEngine, applyStudioProfile } from '@romandevpy/koenji3d'

const app = await createEngine(document.querySelector('main'), {
  orbit: true, preset: 'sunset', autoStart: false
})
const model = await app.loadModel('/models/hall.glb', { fit: false })
// В этом примере пол модели лежит на y = 0. Поверхность приподнята на 2 мм.
const floor = app.addReflector({
  kind: 'wet', width: 7, depth: 14, position: [0, .002, 0],
  strength: 0, resolutionScale: .5
})
const response = await fetch('/lighting/koenji-model.json')
if (!response.ok) throw Error('Профиль света недоступен')
applyStudioProfile(app, await response.json(), { root: model.root, floor })
app.fit(model.root)
app.start()
```

Параметр `root` ограничивает изменение шероховатости стандартными материалами указанного дерева. Повторное применение опирается на исходные значения каждого материала. Если несколько объектов используют общий материал, изменения затронут их все. Параметр `floor` связывает ползунки влажности и размытия с созданной плоскостью. Оба параметра необязательны. При переключении профилей со своим управлением камерой проверь угол обзора после применения.

### Настроить независимо

```js
app.setLighting({
  azimuth: 145, elevation: 14, power: 5.1, color: 0xffbc82,
  fill: 1.04, environment: .8, softness: 1.6,
  fogDensity: .0076, fogColor: 0xffce98
})
Object.assign(app.look, {
  contrast: 1.02, warmth: .08, distortion: 1, aberration: .00037,
  exposure: 1.08, bloom: .105, shafts: 1, flare: 1,
  grain: .019, vignette: .204, saturation: .868
})
// Захватить статичное окружение возле витрины после расстановки объектов.
app.captureEnvironment([1, 1.4, 2], { size: 256 })
// Вертикальное зеркало 2 × 1,5 м, лицевая сторона в направлении +Z.
const mirror = app.addReflector({
  width: 2, depth: 1.5, rotation: [0, 0, 0], position: [0, 1.5, -2],
  roughness: .06, strength: .93
})
```

- Азимут измеряется в градусах от +Z к +X, высота солнца в градусах от горизонта. При смене направления обновляется процедурное небо. Загруженная HDR-панорама сохраняет собственную ориентацию. Для широкой сцены с удалённым фоном можно при создании включить `reversedDepthBuffer: true` на WebGPU.
- `captureEnvironment(position, { size, near, far, exclude })` формирует одну карту окружения для всей сцены из шести направлений и фильтрует её для разных шероховатостей. Размер грани 128, 256 или 512. Передай объекты, которые не должны попадать в захват, в массиве `exclude`. Повторяй после перестановки, вне цикла отрисовки. `clearCapture()`, смена пресета или загрузка новой HDR снимают захват.
- `addReflector` по умолчанию создаёт горизонтальное зеркало. `rotation` задаёт углы XYZ в радианах от плоскости XY, `depth` задаёт длину второй стороны. `kind: 'wet'` добавляет переменную прозрачность и искажения на полу. `strength` и `roughness` меняются от 0 до 1. При нулевой силе проход отключён. `resolutionScale` лежит в интервале (0, 1]. В отражениях плоскостей отсутствуют другие зеркала и вода. Для удаления вызови `mirror.dispose()`.
- Локальное поле непрямого света и процедурные материалы платформы относятся к сцене станции. При импорте GLB итог зависит от качества модели, PBR-карт, света и объёмов вокруг неё. Рекомендации и проверка экспорта находятся в [ASSETS.md](ASSETS.md). Правила для ИИ-агентов собраны в [AGENTS.md](AGENTS.md).

### Выбор качества

| Режим | Возможности |
| --- | --- |
| cinema | WebGPU, HDR, временное сглаживание, контактные тени, объёмный свет по карте теней, размытие камеры, пять уровней свечения, цветокоррекция и зерно |
| balanced | WebGPU, меньший бюджет пикселей и карта теней, 16 вместо 32 шагов объёмного света, без размытия камеры |
| lite | WebGL 2 или WebGPU, материалы PBR, тени и тональная компрессия ACES. Из настроек look действует только exposure |
| auto | По умолчанию cinema, для устройств с неточным указателем balanced. При WebGL 2 или прозрачном фоне всегда lite |

При `backend: 'auto'` Three.js пробует WebGPU и при недоступности переходит на WebGL 2. Можно потребовать `'webgpu'` или `'webgl2'`. Для отладки демо WebGL 2 допиши `?gl` к адресу. Старые браузеры без обоих API не поддерживаются. Если графический контекст потерян, экземпляр останавливается и передаёт ошибку в `onError`. Для восстановления создай новый экземпляр.

### API

- `loadModel(url, { fit, animate, shadows })` принимает стандартный glTF 2.0 или GLB. Все три опции по умолчанию включены. Включается первый клип, если он есть. Доступны `root`, `gltf`, `mixer` и `dispose()`. Для нескольких объектов передай `fit: false`, затем вызови `app.fit(group)`. Декодеры Draco, Meshopt и KTX2 для моделей не подключены. Сервер внешних ресурсов должен разрешать CORS.
- `loadEnvironment(url, background)` настраивает отражения и освещение из HDR. Передай false, чтобы оставить встроенное небо. `setPreset(name)` меняет солнце, небо, заполняющий свет и туман.
- `setShadowBounds([x,y,z], radius)` настраивает центр и радиус зоны теней. Для большой сцены держи эту область рядом с ключевыми объектами.
- Параметры `look` можно менять у работающего экземпляра. Доступны exposure, bloom, shafts, flare, saturation, vignette, grain, contrast, warmth, distortion, aberration, ao и motionBlur. Для резких склеек камеры вызови `resetHistory()`. Сглаживание учитывает движение камеры. Быстро движущиеся объекты могут оставлять след.
- `addWater({ width, depth, position, color, ripple })` возвращает `mesh` и `dispose()`. Каждое зеркало требует дополнительной отрисовки. На телефонах ограничивай число водных поверхностей.
- `mergeStatic(meshes)` объединяет статичные объекты с общим родителем и одним материалом. Возвращает новый Mesh в тех же координатах. Замени исходные объекты в родителе и освободи их уникальные геометрии. Материал остаётся общим. Пример есть в демо.
- `onFrame(fn)` получает шаг и время в секундах, возвращает функцию отписки. `pause()`, `start()` управляют циклом. Для собственной анимации передай `autoStart: false` и вызывай `render(deltaSeconds)`. При скрытии вкладки или уходе за экран автоматическая отрисовка приостанавливается.
- Размер следует за контейнером через ResizeObserver. Для слабых устройств можно задать `maxPixels: 600000`. Если модель загружалась при скрытом контейнере, вызови `resize()` и `fit(model.root)` после показа.
- `dispose()` освобождает загруженные через API модели, воду, освещение, контроллеры, обработчики, буферы и рендерер. Пользовательские объекты остаются ответственностью вызывающего кода. `disposeObject(root)` освобождает обычные геометрии, материалы и текстуры группы. Не применяй его к разделяемым ресурсам до завершения работы всех потребителей.

## Сборка из GitHub

Из каталога engine с Node.js 24 выполни команды ниже.

```sh
npm ci
npm run build
npm run demo
```

`npm pack` создаёт tgz. `npm run offline` собирает демонстрацию в один файл release/Koenji-Atrium.html. `npm test` выполняет браузерные проверки. Нужен Chrome с WebGPU или путь в переменной CHROME. В тесте применяется программный рендерер, поэтому время теста не показывает производительность на устройстве.

## Авторство

Использованы шейдеры из Kōenji Station, Copyright (c) 2026 norio, MIT. Сохраняй LICENSE и THREE-LICENSE.txt в дистрибутиве. В готовые JS-файлы оба текста встраиваются автоматически. У сторонних моделей и панорам свои условия использования.
