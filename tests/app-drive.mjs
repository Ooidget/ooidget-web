// The web application host driven by a script, as ooidget_app_drive drives the native one (ooidget-spec's
// conformance/app/README.md says the form): headless windows, the application's clipboard a fake one.
//   node tests/app-drive.mjs <script.json>      (the observations as JSON on stdout)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApplication } from '../src/app.js'

const KEYS = { Left: 'ArrowLeft', Right: 'ArrowRight', Up: 'ArrowUp', Down: 'ArrowDown' }
const NAMED = new Set(['Tab', 'Enter', 'Escape', 'Backspace', 'Home', 'End', 'F2', ...Object.keys(KEYS)])
const turn = () => new Promise(resolve => setImmediate(resolve))
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

class Driver {
  app = null
  window = null
  bundle = null
  clipboard = ''
  refuses = false
  closed = false
  commands = []
  from = []
  changes = []
  roots = []
  resizes = []
  ran = []
  widths = []
  kept = new Map()
  observed = {}
  onCommand = null
  switched = null
  last = {}   // ("copied", "accepted", "posted", "answered", "result": of the last step that says)

  async start ({ uiFont, fonts = [], bundle }) {
    const clipboard = { read: () => this.clipboard, write: text => !this.refuses && (this.clipboard = text, true) }
    this.app = await createApplication({ clipboard, uiFont: uiFont && fs.readFileSync(uiFont), matchMedia: null })
    for (const [family, file] of fonts) must(await this.app.addFont(family, fs.readFileSync(file)), 'a font', this.app)
    this.bundle = typeof bundle === 'string' ? JSON.parse(fs.readFileSync(bundle, 'utf8')) : bundle
  }

  shown () {
    if (!this.window) throw new Error('no window: "open" comes first')
    return this.window
  }

  open ({ root, width, height, state }) {
    this.window?.close()
    this.window = must(this.app.openHeadless({ width, height, bundle: this.bundle, root }), 'a headless window', this.app)
    this.closed = false
    this.window.onCommand((method, params, from) => this.command(method, params, from))
    this.window.onChange(patch => this.changed(patch))
    this.window.onRoot(root => this.rootShown(root))
    this.window.onResize((width, height) => this.resizes.push([width, height]))
    this.window.onClose(() => { this.closed = true })
    if (state) must(this.window.setState(state), "the window's state", this.app)
  }

  command (method, params, from) {
    this.commands.push(`${method} ${JSON.stringify(params)}`)
    this.from.push(from)
    const asked = this.onCommand
    if (asked?.command !== method) return
    const accepted = this.window.setRoot(asked.root, asked.state)
    const rootInside = this.window.root
    if (asked.set) this.last.accepted = this.window.setState(asked.set)
    this.switched = { accepted, rootInside, stateInside: this.window.state(), toldAfter: '' }
  }

  changed (patch) {
    this.changes.push(patch)
    if (this.switched) this.switched.toldAfter += JSON.stringify(patch)
  }

  rootShown (root) {
    this.roots.push(root)
    if (this.switched) this.switched.leaving = [...this.commands]
  }

  keptState (name) {
    if (!this.kept.has(name)) throw new Error(`no state was kept as ${name}`)
    return this.kept.get(name)
  }

  key (name) {
    const held = { ctrl: false, shift: false }
    for (const modifier of ['Ctrl', 'Shift']) {
      if (!name.startsWith(`${modifier}+`)) continue
      held[modifier.toLowerCase()] = true
      name = name.slice(modifier.length + 1)
    }
    if (!NAMED.has(name) && name.length !== 1) throw new Error(`unknown key ${name}`)
    this.shown().keyDown(KEYS[name] ?? (name.length === 1 ? name.toLowerCase() : name), held)
  }

  pointer ([x, y], calls, held = {}) {
    for (const call of calls) this.shown()[call](x, y, held)
  }

  observation () {
    const common = {
      commands: this.commands, from: this.from, changes: this.changes, roots: this.roots, resizes: this.resizes, ran: this.ran,
      widths: this.widths, clipboard: this.clipboard, closed: this.closed, ...(this.switched && { switched: this.switched }), ...this.last
    }
    const window = this.window
    if (!window || this.closed) return structuredClone(common)
    const cursor = window.cursor()
    return structuredClone({
      ...common,
      root: window.root,
      state: window.state(),
      editing: window.editing,
      error: window.error(),
      cursor: cursor === 'text' ? 'ibeam' : cursor === '' || cursor === 'default' ? 'arrow' : 'other',
      selection: window.selection(),
      size: Object.values(window.size()),
      minTrackSize: window.minimumSize() ?? [0, 0]
    })
  }

  moduleCall ({ module, function: fn, argument }) {
    const result = this.app.call(module, fn, argument)
    this.last.answered = result !== undefined
    this.last.result = result ?? null
  }

  async step (verb, value) {
    const steps = {
      open: () => this.open(value),
      set: () => must(this.shown().setState(value), "the window's state", this.app),
      trySet: () => { this.last.accepted = this.shown().setState(value) },
      call: () => { this.last.accepted = this.shown().call(value.method, value.arguments) },
      keep: () => this.kept.set(value, this.shown().state()),
      root: () => { this.last.accepted = this.shown().setRoot(value.root, value.kept ? this.keptState(value.kept) : value.state) },
      themes: () => must(this.shown().setThemes(value), 'the themes', this.app),
      environment: () => must(this.app.overrideEnvironment(value), 'the environment', this.app),
      draw: () => this.shown().draw(),
      close: () => this.shown().close(),
      resize: () => this.shown().resize(...value),
      paint: () => this.shown().draw(),
      click: () => this.pointer(value, ['pointerMove', 'pointerDown', 'pointerUp']),
      shiftClick: () => this.pointer(value, ['pointerMove', 'pointerDown', 'pointerUp'], { shift: true }),
      rightClick: () => this.pointer(value, ['pointerMove', 'contextMenu']),
      down: () => this.pointer(value, ['pointerDown']),
      move: () => this.pointer(value, ['pointerMove']),
      up: () => this.pointer(value, ['pointerUp']),
      wheel: () => this.shown().wheel(...value),
      key: () => this.key(value),
      type: () => this.shown().type(value),
      onCommand: () => { this.onCommand = value },
      refuseClipboard: () => { this.refuses = value },
      copy: async () => { this.last.copied = await this.shown().copyText(value) },
      select: () => must(this.shown().select(value), 'the selection', this.app),
      post: () => { this.last.posted = this.app.post(() => this.ran.push(value)) },
      loop: async () => { await turn(); await turn() },
      free: () => { this.app.free(); this.window = null },
      measure: () => this.widths.push(this.app.textWidth(value.text, value.size, value.family, value.weight)),
      wait: () => wait(value),
      addModules: () => { this.last.accepted = this.app.addModules(value) },
      moduleCall: () => this.moduleCall(value),
      observe: () => { this.observed[value] = this.observation() }
    }
    if (!Object.hasOwn(steps, verb)) throw new Error(`unknown step ${verb}`)
    await steps[verb]()
  }
}

function must (answer, what, app) {
  if (!answer) throw new Error(`${what}: ${app.lastError}`)
  return answer
}

/** The observations of a script, as an object. */
export async function drive (script) {
  const driver = new Driver()
  await driver.start(script)
  try {
    for (const step of script.steps) {
      const members = Object.entries(step)
      if (members.length !== 1) throw new Error(`a step is an object of one member: ${JSON.stringify(step)}`)
      await driver.step(...members[0])
    }
  } finally {
    driver.app.free()
  }
  return driver.observed
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) {
    console.error('usage: node tests/app-drive.mjs <script.json>')
    process.exit(2)
  }
  try {
    console.log(JSON.stringify(await drive(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')))))
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
