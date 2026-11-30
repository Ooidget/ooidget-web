// The page of app-page.test.mjs: one window shown.
import { createApplication } from '/web/src/app.js'
// (an asset: a square of one colour, as a bundle carries it)
function square (colour) {
  return `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="${colour}"/></svg>`)}`
}
const bundle = {
  components: {
    page: { widget: { size: [400, 300], minSize: ['{least.width}', 100], state: { name: 'Ada' }, layers: [], children: [{ use: 'field', frame: { l: 20, t: 20, w: 200, h: 28 }, bind: { name: 'name' } }] } },
    field: { widget: { size: [200, 28], state: { name: '' }, focusable: true, role: 'textbox', label: "'Name'", layers: [{ shape: 'rect', effects: [{ type: 'fill', color: '#e5e5ea' }] }, { runs: [{ text: 's.name' }], box: [8, 5, 184, 18], size: 13, color: '#1d1d1f', align: 'left', alignBy: 'advance', input: { text: true, value: 's.name', commit: "({ name: v, $cmd: 'named' })" } }] } },
    bare: { widget: { size: [400, 300], layers: [] } },
    // (a picture of the bundle's own, and one resolved against the application's asset base)
    pictures: { widget: { size: [100, 50], state: { picture: 'red.svg' }, layers: [{ image: '$picture', box: [0, 0, 50, 50] }, { image: 'green.png', box: [50, 0, 50, 50] }] } },
    themed: { widget: { size: [10, 10], layers: [{ shape: 'rect', effects: [{ type: 'fill', color: '{paint}' }] }] } },
    words: { widget: { size: [200, 40], layers: [{ shape: 'rect', effects: [{ type: 'fill', color: '#ffffff' }] }, { text: "'Hamburgefons 0123'", box: [8, 8, 184, 24], font: 'mono', size: 15, color: '#1d1d1f', align: 'left', selectable: true }] } }
  },
  assets: { 'red.svg': square('#ff0000'), 'blue.svg': square('#0000ff') },
  tokens: {
    small: { least: { width: { $type: 'number', $value: 200 } }, paint: { $type: 'color', $value: '#ff0000' } },
    large: { least: { width: { $type: 'number', $value: 320 } }, paint: { $type: 'color', $value: '#0000ff' } },
    $themes: [
      { group: 'Size', name: 'small', selectedTokenSets: { small: 'enabled' } },
      { group: 'Size', name: 'large', selectedTokenSets: { large: 'enabled' } }
    ],
    $metadata: { tokenSetOrder: ['small', 'large'], activeThemes: ['Size/small'] }
  }
}
// (what the page could not do, and what the window told)
window.violations = []
document.addEventListener('securitypolicyviolation', e => window.violations.push(e.violatedDirective + ' ' + e.blockedURI))
window.told = []
// (the application's clipboard, the test's own: the desktop's is never touched)
window.copied = []
const app = await createApplication({ assetBase: '/pictures/', clipboard: { read: () => '', write: text => window.copied.push(text) > 0 } })
await app.addFont('mono', '/fonts/JetBrainsMono-Regular.ttf')
Object.assign(window, { app, bundle })
window.shown = app.open({ element: document.getElementById('host'), width: 400, height: 300, bundle, root: 'page' })
window.shown.onCommand(method => window.told.push([method, window.shown.root]))
window.shown.onChange(patch => window.told.push([patch, window.shown.root]))
window.ready = true
