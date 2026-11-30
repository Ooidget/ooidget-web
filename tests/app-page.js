// The page of app-page.test.mjs: one window shown.
import { createApplication } from '/web/src/app.js'
const bundle = {
  components: {
    page: { widget: { size: [400, 300], minSize: ['{least.width}', 100], state: { name: 'Ada' }, layers: [], children: [{ use: 'field', frame: { l: 20, t: 20, w: 200, h: 28 }, bind: { name: 'name' } }] } },
    field: { widget: { size: [200, 28], state: { name: '' }, focusable: true, layers: [{ shape: 'rect', effects: [{ type: 'fill', color: '#e5e5ea' }] }, { runs: [{ text: 's.name' }], box: [8, 5, 184, 18], size: 13, color: '#1d1d1f', align: 'left', alignBy: 'advance', input: { text: true, value: 's.name', commit: "({ name: v, $cmd: 'named' })" } }] } },
    bare: { widget: { size: [400, 300], layers: [] } }
  },
  tokens: {
    small: { least: { width: { $type: 'number', $value: 200 } } },
    large: { least: { width: { $type: 'number', $value: 320 } } },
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
const app = await createApplication()
window.shown = app.open({ element: document.getElementById('host'), width: 400, height: 300, bundle, root: 'page' })
window.shown.onCommand(method => window.told.push([method, window.shown.root]))
window.shown.onChange(patch => window.told.push([patch, window.shown.root]))
window.ready = true
